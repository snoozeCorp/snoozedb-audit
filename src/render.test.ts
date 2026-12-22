import { describe, expect, it } from "vitest";
import { db, NOW, scanResult } from "./fixtures.js";
import { loadPrices } from "./prices.js";
import { CTA, FORMATS, render } from "./render.js";
import { buildReport } from "./report.js";
import type { ScanResult } from "./types.js";

const prices = loadPrices();
const report = (overrides: Partial<ScanResult> = {}, extended = false) =>
  buildReport({ scan: scanResult(overrides), prices, now: NOW, extended });
const snapshot = {
  id: "final",
  region: "us-east-1",
  sourceInstanceId: "gone",
  sourceResourceId: "db-GONE",
  copiedFromRegion: "eu-west-1",
  allocatedGb: 100,
};
const full = report(
  {
    instances: [
      db({ engineVersion: "12.22" }),
      db({ id: "api-dev", multiAz: false }),
      db({ id: "legacy", multiAz: false, engineVersion: "13.9", status: "stopped" }),
      db({ id: "frozen", engineVersion: "14.15", extendedSupportDisabled: true }),
      db({ id: "member", engine: "aurora-mysql", inCluster: true }),
    ],
    snapshots: [snapshot],
    addresses: [{ id: "1.2.3.4", region: "us-east-1" }],
    volumes: [{ id: "vol-1", region: "eu-west-3", type: "gp3", sizeGb: 100 }],
  },
  true,
);

const hostile = (id: string) => report({ snapshots: [{ ...snapshot, id }] });

describe("render", () => {
  it("shows the hand-checkable numbers in the table", () => {
    const text = render(full, "table", { cta: true });
    expect(text).toMatch(/orders .*postgres 12\.22 .*\$584\.00 .*\$1,168\.00 from 2027-03-01/);
    expect(text).toMatch(/api-dev .*\$220\.96/);
    expect(text).toContain("$808.61 / month");
    expect(text).toContain("$9,703.26 / year");
    expect(text).toContain("up to $9.50");
    expect(text).toContain("copied from eu-west-1");
    expect(text).toContain("AWS prices of 2026-12-18");
    expect(text).toMatch(/1 Aurora or Multi-AZ DB cluster instance not analyzed/);
  });

  it("writes markdown tables", () => {
    const text = render(full, "markdown", { cta: true });
    expect(text).toContain("## RDS Extended Support");
    expect(text).toMatch(/^\| --- /m);
  });

  it("writes JSON that round-trips the report", () => {
    expect(JSON.parse(render(full, "json", { cta: true }))).toEqual(
      JSON.parse(JSON.stringify(full)),
    );
  });

  it("writes one CSV row per finding, marking what the total includes", () => {
    const lines = render(full, "csv", { cta: true }).trimEnd().split("\n");
    expect(lines[0]).toBe(
      "check,region,resource,details,status,monthly_usd,in_total,next_date,next_monthly_usd",
    );
    expect(lines).toHaveLength(8);
    expect(lines[1]).toBe(
      "extended-support,us-east-1,orders,postgres 12.22 db.r6g.xlarge Multi-AZ,charged," +
        "584.00,true,2027-03-01,1168.00",
    );
    expect(lines.find((line) => line.startsWith("snapshot,"))).toContain("9.50,false");
    expect(lines.find((line) => line.startsWith("snapshot,"))).toContain("copied from eu-west-1");
  });

  it("adds the CTA last, to table and markdown only", () => {
    for (const format of FORMATS) {
      const text = render(full, format, { cta: true });
      const expected = format === "table" || format === "markdown";
      expect(text.trimEnd().endsWith(CTA)).toBe(expected);
      expect(render(full, format, { cta: false })).not.toContain("snoozedb.com");
    }
  });

  it("says so when nothing is found", () => {
    expect(render(report(), "table", { cta: false })).toContain("No waste found.");
    expect(render(report(), "markdown", { cta: false })).toContain("No waste found.");
    expect(render(report(), "csv", { cta: false }).trimEnd().split("\n")).toHaveLength(1);
  });

  it("flags a partial scan and never calls it clean", () => {
    const issue = { region: "us-east-1", action: "rds:DescribeDBInstances", message: "denied" };
    const text = render(report({ issues: [issue] }), "table", { cta: false });
    expect(text).toContain("INCOMPLETE SCAN");
    expect(text).toContain("rds:DescribeDBInstances");
    expect(text).not.toContain("No waste found");
  });

  it("groups the same refusal across regions and actions", () => {
    const regions = ["ap-south-1", "eu-north-1", "us-east-1"];
    const actions = ["rds:DescribeDBInstances", "rds:DescribeDBSnapshots"];
    const issues = regions.flatMap((region) =>
      actions.map((action) => ({ region, action, message: "Blocked" })),
    );
    issues.push({ region: "eu-west-3", action: "ec2:DescribeVolumes", message: "Other" });
    const text = render(report({ issues }), "table", { cta: false });
    expect(text).toContain(
      "  Blocked\n" +
        "    Regions: ap-south-1, eu-north-1, us-east-1\n" +
        "    Actions: rds:DescribeDBInstances, rds:DescribeDBSnapshots\n" +
        "  Other\n    Regions: eu-west-3\n    Actions: ec2:DescribeVolumes\n",
    );
  });

  it("shows unknown prices as unknown", () => {
    const unknown = report({
      instances: [db({ engineVersion: "13.9", instanceClass: "db.zz9.large" })],
    });
    const text = render(unknown, "table", { cta: false });
    expect(text).toContain("unknown");
    expect(text).toMatch(/1 finding with an unknown price/);
  });

  it("neutralizes hostile text", () => {
    const table = render(hostile("a\u001B[31m\nb\u202E"), "table", { cta: false });
    expect(table).toContain("a[31mb");
    expect(render(hostile("a|b<img>`"), "markdown", { cta: false })).toContain("a\\|b\\<img\\>\\`");
    expect(render(hostile('=HYPERLINK("x")'), "csv", { cta: false })).toContain(
      `"'=HYPERLINK(""x"")"`,
    );
  });
});
