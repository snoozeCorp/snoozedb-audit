import {
  DescribeAddressesCommand,
  DescribeRegionsCommand,
  EC2Client,
  paginateDescribeVolumes,
  type Address,
  type Volume,
} from "@aws-sdk/client-ec2";
import {
  paginateDescribeDBInstances,
  paginateDescribeDBSnapshots,
  RDSClient,
  type DBInstance,
  type DBSnapshot,
} from "@aws-sdk/client-rds";
import type {
  DbInstance,
  DbSnapshot,
  ScanIssue,
  ScanResult,
  UnassociatedAddress,
  UnattachedVolume,
} from "./types.js";

const PARALLEL_REGIONS = 8;
const FALLBACK_REGION = "us-east-1";
const EXTENDED_SUPPORT_DISABLED = "open-source-rds-extended-support-disabled";
const TIMEOUTS = { connectionTimeout: 5_000, requestTimeout: 20_000, throwOnRequestTimeout: true };

const DENIED_ERRORS = new Set(["AccessDenied", "AccessDeniedException", "UnauthorizedOperation"]);
const CREDENTIAL_ERRORS = new Set([
  "AuthFailure",
  "CredentialsProviderError",
  "ExpiredToken",
  "ExpiredTokenException",
  "InvalidAccessKeyId",
  "InvalidClientTokenId",
  "RequestExpired",
  "SignatureDoesNotMatch",
  "TokenProviderError",
  "UnrecognizedClientException",
]);

export interface ScanOptions {
  /** Region to scan or, with `allRegions`, the region that lists the others. */
  region: string | null;
  allRegions: boolean;
  profile: string | null;
  extended: boolean;
}

/** Nothing could be read: bad credentials, or the region list was refused. */
export class AwsAccessError extends Error {
  override name = "AwsAccessError";
}

type ClientConfig = ConstructorParameters<typeof RDSClient>[0] & { region: string };

interface CallResult<T> {
  items: T[] | null;
  issue: ScanIssue | null;
  credentialsRejected: boolean;
}

function errorDetails(error: unknown): { name: string; message: string } {
  if (error instanceof Error) return { name: error.name, message: error.message };
  return { name: "Error", message: String(error) };
}

function credentialsError(profile: string | null, reason: string): AwsAccessError {
  const fromEnvironment = process.env["AWS_PROFILE"];
  const name = profile ?? fromEnvironment;
  const origin = profile ? "" : ", from AWS_PROFILE";
  const target = name ? `profile "${name}"${origin}` : "the default credential chain";
  const login = name ? `aws sso login --profile ${name}` : "aws sso login";
  return new AwsAccessError(
    `AWS credentials are missing, expired or invalid (${target}).\n` +
      `Reason: ${reason}\nWith AWS SSO, run: ${login}\n` +
      "To use another profile, add --profile <name>",
  );
}

/** Uses our own text for refusals: the AWS message contains the account ID and caller ARN. */
function describeFailure(error: unknown): string {
  const { name, message } = errorDetails(error);
  if (DENIED_ERRORS.has(name)) {
    return message.includes("service control policy")
      ? "Blocked by an AWS organization policy (SCP)"
      : "Access denied: missing IAM permission";
  }
  if (CREDENTIAL_ERRORS.has(name)) return `Credentials rejected in this region (${name})`;
  return `${name}: ${message}`;
}

/** Runs one AWS read and turns a failure into an issue, so other reads can continue. */
async function attempt<T>(
  region: string,
  action: string,
  read: () => Promise<T[]>,
): Promise<CallResult<T>> {
  try {
    return { items: await read(), issue: null, credentialsRejected: false };
  } catch (error) {
    return {
      items: null,
      issue: { region, action, message: describeFailure(error) },
      credentialsRejected: CREDENTIAL_ERRORS.has(errorDetails(error).name),
    };
  }
}

/** True for a replica, or for the source of an instance or Aurora cluster replica. */
function hasReplication(db: DBInstance): boolean {
  const replicas = [
    ...(db.ReadReplicaDBInstanceIdentifiers ?? []),
    ...(db.ReadReplicaDBClusterIdentifiers ?? []),
  ];
  const source =
    db.ReadReplicaSourceDBInstanceIdentifier ?? db.ReadReplicaSourceDBClusterIdentifier;
  return replicas.length > 0 || source !== undefined;
}

function toInstance(db: DBInstance, region: string): DbInstance {
  const tags = (db.TagList ?? []).map((tag) => [tag.Key ?? "", tag.Value ?? ""]);
  return {
    id: db.DBInstanceIdentifier ?? "",
    region,
    engine: db.Engine ?? "",
    engineVersion: db.EngineVersion ?? "",
    instanceClass: db.DBInstanceClass ?? "",
    multiAz: db.MultiAZ === true,
    status: db.DBInstanceStatus ?? "",
    resourceId: db.DbiResourceId ?? "",
    inCluster: db.DBClusterIdentifier !== undefined,
    extendedSupportDisabled: db.EngineLifecycleSupport === EXTENDED_SUPPORT_DISABLED,
    hasReplication: hasReplication(db),
    tags: Object.fromEntries(tags),
  };
}

function toSnapshot(snapshot: DBSnapshot, region: string): DbSnapshot {
  const { SourceRegion: source } = snapshot;
  return {
    id: snapshot.DBSnapshotIdentifier ?? "",
    region,
    sourceInstanceId: snapshot.DBInstanceIdentifier ?? "",
    sourceResourceId: snapshot.DbiResourceId ?? "",
    copiedFromRegion: source && source !== region ? source : null,
    allocatedGb: snapshot.AllocatedStorage ?? 0,
  };
}

/** AWS does not charge for addresses from a customer's own pool. */
function isIdleAmazonAddress(address: Address): boolean {
  const ownPool = address.PublicIpv4Pool?.startsWith("ipv4pool-") ?? false;
  return address.AssociationId === undefined && !ownPool;
}

function toVolume(volume: Volume, region: string): UnattachedVolume {
  return {
    id: volume.VolumeId ?? "",
    region,
    type: volume.VolumeType ?? "",
    sizeGb: volume.Size ?? 0,
  };
}

async function readInstances(client: RDSClient, region: string): Promise<DbInstance[]> {
  const instances: DbInstance[] = [];
  for await (const page of paginateDescribeDBInstances({ client }, {})) {
    for (const db of page.DBInstances ?? []) instances.push(toInstance(db, region));
  }
  return instances;
}

async function readSnapshots(client: RDSClient, region: string): Promise<DbSnapshot[]> {
  const snapshots: DbSnapshot[] = [];
  for await (const page of paginateDescribeDBSnapshots({ client }, { SnapshotType: "manual" })) {
    for (const snapshot of page.DBSnapshots ?? []) {
      if (snapshot.Status === "available") snapshots.push(toSnapshot(snapshot, region));
    }
  }
  return snapshots;
}

async function readAddresses(client: EC2Client, region: string): Promise<UnassociatedAddress[]> {
  const { Addresses: addresses = [] } = await client.send(new DescribeAddressesCommand({}));
  return addresses
    .filter(isIdleAmazonAddress)
    .map((address) => ({ id: address.PublicIp ?? address.AllocationId ?? "", region }));
}

async function readVolumes(client: EC2Client, region: string): Promise<UnattachedVolume[]> {
  const volumes: UnattachedVolume[] = [];
  const input = { Filters: [{ Name: "status", Values: ["available"] }] };
  for await (const page of paginateDescribeVolumes({ client, pageSize: 500 }, input)) {
    for (const volume of page.Volumes ?? []) volumes.push(toVolume(volume, region));
  }
  return volumes;
}

async function scanRegion(config: ClientConfig, extended: boolean) {
  const { region } = config;
  const rds = new RDSClient(config);
  const ec2 = new EC2Client(config);
  const skipped = { items: [], issue: null, credentialsRejected: false };
  const [instances, snapshots, addresses, volumes] = await Promise.all([
    attempt(region, "rds:DescribeDBInstances", () => readInstances(rds, region)),
    attempt(region, "rds:DescribeDBSnapshots", () => readSnapshots(rds, region)),
    extended ? attempt(region, "ec2:DescribeAddresses", () => readAddresses(ec2, region)) : skipped,
    extended ? attempt(region, "ec2:DescribeVolumes", () => readVolumes(ec2, region)) : skipped,
  ]);
  rds.destroy();
  ec2.destroy();
  // Without the instance list, every snapshot would look like an orphan.
  if (instances.issue) snapshots.items = null;
  if (instances.issue && !snapshots.issue) {
    instances.issue.message += ". Snapshots in this region were not checked either";
  }
  return { instances, snapshots, addresses, volumes };
}

async function listRegions(config: ClientConfig, profile: string | null): Promise<string[]> {
  const client = new EC2Client(config);
  try {
    const { Regions: regions = [] } = await client.send(new DescribeRegionsCommand({}));
    return regions.flatMap(({ RegionName: name }) => (name ? [name] : [])).toSorted();
  } catch (error) {
    const { name, message } = errorDetails(error);
    if (CREDENTIAL_ERRORS.has(name)) throw credentialsError(profile, `${name}: ${message}`);
    throw new AwsAccessError(
      `Could not list regions with ec2:DescribeRegions. ${describeFailure(error)}`,
    );
  } finally {
    client.destroy();
  }
}

/** Resolves credentials once, so SSO and credential processes do not run for every region. */
async function clientConfig(region: string, profile: string | null): Promise<ClientConfig> {
  const base = { region, requestHandler: TIMEOUTS, ...(profile && { profile }) };
  const { credentials } = new RDSClient(base).config;
  try {
    await credentials();
  } catch (error) {
    const { name, message } = errorDetails(error);
    throw credentialsError(profile, `${name}: ${message}`);
  }
  return { ...base, credentials };
}

/** Region from AWS_REGION, AWS_DEFAULT_REGION (ignored by the SDK), then the AWS profile. */
export async function resolveRegion(profile: string | null): Promise<string | null> {
  const fromEnvironment = process.env["AWS_REGION"] || process.env["AWS_DEFAULT_REGION"];
  if (fromEnvironment) return fromEnvironment;
  try {
    return await new RDSClient(profile ? { profile } : {}).config.region();
  } catch {
    // The SDK throws when no region is configured. The caller explains what to do.
    return null;
  }
}

type RegionScan = Awaited<ReturnType<typeof scanRegion>>;

async function scanRegions(
  config: ClientConfig,
  regions: readonly string[],
  extended: boolean,
): Promise<RegionScan[]> {
  const results: RegionScan[] = [];
  const queue = [...regions.entries()];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [index, region] = next;
      results[index] = await scanRegion({ ...config, region }, extended);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_REGIONS }, worker));
  return results;
}

/** Reads RDS and, with `extended`, EC2 data. Makes no other call and changes nothing. */
export async function scan(options: ScanOptions): Promise<ScanResult> {
  const { profile, extended, allRegions } = options;
  const config = await clientConfig(options.region ?? FALLBACK_REGION, profile);
  const regions = allRegions ? await listRegions(config, profile) : [config.region];
  const results = await scanRegions(config, regions, extended);
  const calls = results.flatMap((result) => Object.values(result));
  const issues = calls.flatMap(({ issue }) => issue ?? []);
  const anyRegionRead = results.some((result) => result.instances.items !== null);
  const [firstIssue] = issues;
  if (
    firstIssue &&
    !anyRegionRead &&
    calls.every((call) => !call.issue || call.credentialsRejected)
  ) {
    throw credentialsError(profile, firstIssue.message);
  }
  return {
    regions,
    instances: results.flatMap((result) => result.instances.items ?? []),
    snapshots: results.flatMap((result) => result.snapshots.items ?? []),
    addresses: results.flatMap((result) => result.addresses.items ?? []),
    volumes: results.flatMap((result) => result.volumes.items ?? []),
    issues,
  };
}
