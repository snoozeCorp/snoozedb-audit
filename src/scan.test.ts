import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeAws, type FakeAws, type FakeHandler } from "./fake-aws.js";
import { AwsAccessError, resolveRegion, scan } from "./scan.js";

const INSTANCE = `<DBInstance><DBInstanceIdentifier>orders</DBInstanceIdentifier>
  <DbiResourceId>db-1</DbiResourceId>
  <Engine>postgres</Engine><EngineVersion>12.22</EngineVersion>
  <DBInstanceClass>db.r6g.xlarge</DBInstanceClass><MultiAZ>true</MultiAZ>
  <DBInstanceStatus>available</DBInstanceStatus>
  <EngineLifecycleSupport>open-source-rds-extended-support</EngineLifecycleSupport>
  <TagList><Tag><Key>env</Key><Value>dev</Value></Tag></TagList></DBInstance>`;
const CLUSTER_MEMBER = `<DBInstance><DBInstanceIdentifier>member</DBInstanceIdentifier>
  <Engine>aurora-mysql</Engine><EngineVersion>8.0.mysql_aurora.3.08.0</EngineVersion>
  <DBInstanceClass>db.r6g.large</DBInstanceClass><MultiAZ>false</MultiAZ>
  <DBClusterIdentifier>cluster</DBClusterIdentifier>
  <DBInstanceStatus>stopped</DBInstanceStatus></DBInstance>`;
const SNAPSHOTS = `<DBSnapshots>
  <DBSnapshot><DBSnapshotIdentifier>old</DBSnapshotIdentifier><DbiResourceId>db-2</DbiResourceId>
    <DBInstanceIdentifier>gone</DBInstanceIdentifier><AllocatedStorage>100</AllocatedStorage>
    <Status>available</Status><SourceRegion>eu-west-1</SourceRegion></DBSnapshot>
  <DBSnapshot><DBSnapshotIdentifier>making</DBSnapshotIdentifier>
    <DBInstanceIdentifier>gone</DBInstanceIdentifier><AllocatedStorage>1</AllocatedStorage>
    <Status>creating</Status></DBSnapshot></DBSnapshots>`;
const ADDRESSES = `<addressesSet>
  <item><publicIp>1.1.1.1</publicIp><allocationId>a-1</allocationId>
    <publicIpv4Pool>amazon</publicIpv4Pool></item>
  <item><publicIp>2.2.2.2</publicIp><allocationId>a-2</allocationId>
    <associationId>as-2</associationId><publicIpv4Pool>amazon</publicIpv4Pool></item>
  <item><publicIp>3.3.3.3</publicIp><allocationId>a-3</allocationId>
    <publicIpv4Pool>ipv4pool-ec2-012345</publicIpv4Pool></item></addressesSet>`;
const VOLUMES = `<volumeSet><item><volumeId>vol-1</volumeId><volumeType>gp3</volumeType>
  <size>100</size></item></volumeSet>`;
const REGIONS = `<regionInfo><item><regionName>eu-west-3</regionName></item>
  <item><regionName>us-east-1</regionName></item></regionInfo>`;

const RESPONSES: Record<string, string> = {
  DescribeDBSnapshots: SNAPSHOTS,
  DescribeAddresses: ADDRESSES,
  DescribeVolumes: VOLUMES,
  DescribeRegions: REGIONS,
};

const answer: FakeHandler = ({ action, params }) => {
  if (action !== "DescribeDBInstances") return RESPONSES[action] ?? "";
  if (params.get("Marker") === "page-2") return `<DBInstances>${CLUSTER_MEMBER}</DBInstances>`;
  return `<Marker>page-2</Marker><DBInstances>${INSTANCE}</DBInstances>`;
};

const ONE_REGION = { region: "us-east-1", allRegions: false, profile: null, extended: false };
let aws: FakeAws;

async function serve(handler: FakeHandler) {
  aws = await startFakeAws(handler);
  vi.stubEnv("AWS_ENDPOINT_URL", aws.url);
}

beforeEach(() => {
  const directory = mkdtempSync(join(tmpdir(), "snoozedb-audit-"));
  writeFileSync(
    join(directory, "credentials"),
    "[other]\naws_access_key_id = AKIAPROFILE\naws_secret_access_key = test\n",
  );
  writeFileSync(join(directory, "config"), "[profile other]\nregion = eu-west-3\n");
  vi.stubEnv("AWS_SHARED_CREDENTIALS_FILE", join(directory, "credentials"));
  vi.stubEnv("AWS_CONFIG_FILE", join(directory, "config"));
  vi.stubEnv("AWS_ACCESS_KEY_ID", "AKIAENV");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test");
  for (const name of ["AWS_SESSION_TOKEN", "AWS_PROFILE", "AWS_REGION", "AWS_DEFAULT_REGION"]) {
    vi.stubEnv(name, undefined);
  }
  vi.stubEnv("AWS_EC2_METADATA_DISABLED", "true");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await aws?.close();
});

const instance = (id: string, extra: string) =>
  `<DBInstance><DBInstanceIdentifier>${id}</DBInstanceIdentifier>${extra}</DBInstance>`;

describe("scan", () => {
  it("reads every page and maps instances and finished manual snapshots", async () => {
    await serve(answer);
    const result = await scan(ONE_REGION);
    expect(result.issues).toEqual([]);
    expect(result.instances).toMatchObject([
      {
        id: "orders",
        resourceId: "db-1",
        multiAz: true,
        status: "available",
        inCluster: false,
        tags: { env: "dev" },
      },
      { id: "member", multiAz: false, status: "stopped", inCluster: true, tags: {} },
    ]);
    expect(result.snapshots).toEqual([
      {
        id: "old",
        region: "us-east-1",
        sourceInstanceId: "gone",
        sourceResourceId: "db-2",
        copiedFromRegion: "eu-west-1",
        allocatedGb: 100,
      },
    ]);
    const snapshotCall = aws.requests.find(({ action }) => action === "DescribeDBSnapshots");
    expect(snapshotCall?.params.get("SnapshotType")).toBe("manual");
  });

  it("reads replication on both sides and the Extended Support opt-out", async () => {
    const list = [
      instance(
        "source",
        "<ReadReplicaDBInstanceIdentifiers><ReadReplicaDBInstanceIdentifier>replica" +
          "</ReadReplicaDBInstanceIdentifier></ReadReplicaDBInstanceIdentifiers>",
      ),
      instance(
        "replica",
        "<ReadReplicaSourceDBInstanceIdentifier>source</ReadReplicaSourceDBInstanceIdentifier>",
      ),
      instance(
        "aurora-source",
        "<ReadReplicaDBClusterIdentifiers><ReadReplicaDBClusterIdentifier>cluster" +
          "</ReadReplicaDBClusterIdentifier></ReadReplicaDBClusterIdentifiers>",
      ),
      instance(
        "cluster-replica",
        "<ReadReplicaSourceDBClusterIdentifier>cluster</ReadReplicaSourceDBClusterIdentifier>",
      ),
      instance(
        "opted-out",
        "<EngineLifecycleSupport>open-source-rds-extended-support-disabled</EngineLifecycleSupport>",
      ),
    ];
    await serve(({ action }) =>
      action === "DescribeDBInstances" ? `<DBInstances>${list.join("")}</DBInstances>` : "",
    );
    const { instances } = await scan(ONE_REGION);
    expect(instances.map((db) => [db.hasReplication, db.extendedSupportDisabled])).toEqual([
      [true, false],
      [true, false],
      [true, false],
      [true, false],
      [false, true],
    ]);
  });

  it("only calls the read actions in the README policy", async () => {
    await serve(answer);
    await scan({ ...ONE_REGION, allRegions: true, extended: true });
    expect(new Set(aws.requests.map(({ action }) => action))).toEqual(
      new Set([
        "DescribeDBInstances",
        "DescribeDBSnapshots",
        "DescribeRegions",
        "DescribeAddresses",
        "DescribeVolumes",
      ]),
    );
  });

  it("does not call EC2 for one region without --extended", async () => {
    await serve(answer);
    await scan(ONE_REGION);
    expect(new Set(aws.requests.map(({ action }) => action))).toEqual(
      new Set(["DescribeDBInstances", "DescribeDBSnapshots"]),
    );
  });

  it("scans every enabled region", async () => {
    await serve(answer);
    const result = await scan({ ...ONE_REGION, allRegions: true });
    expect(result.regions).toEqual(["eu-west-3", "us-east-1"]);
    expect(result.instances).toHaveLength(4);
  });

  it("keeps unassociated Amazon addresses and drops used and own ones", async () => {
    await serve(answer);
    const result = await scan({ ...ONE_REGION, extended: true });
    expect(result.addresses).toEqual([{ id: "1.1.1.1", region: "us-east-1" }]);
    expect(result.volumes).toEqual([
      { id: "vol-1", region: "us-east-1", type: "gp3", sizeGb: 100 },
    ]);
  });

  it("names the missing permission, without the caller ARN, and keeps the rest", async () => {
    await serve((request) =>
      request.action === "DescribeDBSnapshots"
        ? { status: 403, code: "AccessDenied" }
        : answer(request),
    );
    const result = await scan(ONE_REGION);
    expect(result.instances).toHaveLength(2);
    expect(result.issues).toMatchObject([
      { region: "us-east-1", action: "rds:DescribeDBSnapshots" },
    ]);
    expect(result.issues[0]?.message).toMatch(/access denied/i);
    expect(result.issues[0]?.message).not.toContain("arn:");
  });

  it("does not blame the IAM policy for an organization policy", async () => {
    const reason = "with an explicit deny in a service control policy: arn:aws:organizations::1";
    await serve(() => ({ status: 403, code: "AccessDenied", reason }));
    const { issues } = await scan(ONE_REGION);
    for (const { message } of issues) {
      expect(message).toMatch(/^Blocked by an AWS organization policy \(SCP\)/);
      expect(message).not.toMatch(/IAM|arn:/);
    }
  });

  it("does not report snapshots as orphans when instances could not be read", async () => {
    await serve((request) =>
      request.action === "DescribeDBInstances"
        ? { status: 403, code: "AccessDenied" }
        : answer(request),
    );
    const result = await scan(ONE_REGION);
    expect(result.snapshots).toEqual([]);
    expect(result.issues[0]?.message).toMatch(/snapshots/i);
  });

  it("uses the named profile even when keys are in the environment", async () => {
    await serve(answer);
    await scan({ ...ONE_REGION, profile: "other" });
    expect(new Set(aws.requests.map(({ accessKeyId }) => accessKeyId))).toEqual(
      new Set(["AKIAPROFILE"]),
    );
  });

  it("stops on expired credentials", async () => {
    await serve(() => ({ status: 403, code: "ExpiredToken" }));
    await expect(scan(ONE_REGION)).rejects.toThrow(AwsAccessError);
    await expect(scan(ONE_REGION)).rejects.toThrow(/aws sso login/);
  });

  it("names the profile set by AWS_PROFILE when its credentials are rejected", async () => {
    vi.stubEnv("AWS_ACCESS_KEY_ID", undefined);
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", undefined);
    vi.stubEnv("AWS_PROFILE", "other");
    await serve(() => ({ status: 403, code: "InvalidClientTokenId" }));
    await expect(scan(ONE_REGION)).rejects.toThrow(
      /profile "other", from AWS_PROFILE[^]*--profile other/,
    );
  });

  it("keeps going when only one region rejects the credentials of an empty account", async () => {
    await serve(({ action, region }) => {
      if (action === "DescribeRegions") return REGIONS;
      return region === "eu-west-3" ? { status: 403, code: "InvalidClientTokenId" } : "";
    });
    const result = await scan({ ...ONE_REGION, allRegions: true });
    expect(result.instances).toEqual([]);
    expect(new Set(result.issues.map(({ region }) => region))).toEqual(new Set(["eu-west-3"]));
  });

  it("stops on a missing profile", async () => {
    await serve(answer);
    await expect(scan({ ...ONE_REGION, profile: "nope" })).rejects.toThrow(AwsAccessError);
    expect(aws.requests).toEqual([]);
  });

  it("stops when regions cannot be listed", async () => {
    await serve(() => ({ status: 403, code: "UnauthorizedOperation" }));
    await expect(scan({ ...ONE_REGION, allRegions: true })).rejects.toThrow(/ec2:DescribeRegions/);
  });
});

describe("resolveRegion", () => {
  it("reads AWS_REGION, then AWS_DEFAULT_REGION, then the profile", async () => {
    vi.stubEnv("AWS_DEFAULT_REGION", "eu-west-1");
    expect(await resolveRegion(null)).toBe("eu-west-1");
    vi.stubEnv("AWS_REGION", "us-west-2");
    expect(await resolveRegion(null)).toBe("us-west-2");
    vi.stubEnv("AWS_REGION", undefined);
    vi.stubEnv("AWS_DEFAULT_REGION", undefined);
    expect(await resolveRegion("other")).toBe("eu-west-3");
    expect(await resolveRegion(null)).toBeNull();
  });
});
