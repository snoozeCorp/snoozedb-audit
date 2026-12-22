import { describe, expect, it } from "vitest";
import { parseCsvLine, RegionPriceBuilder } from "./update-prices.ts";

const COMPUTE = {
  TermType: "OnDemand",
  Unit: "Hrs",
  "Instance Type": "db.r6g.xlarge",
  vCPU: "4",
  "Database Engine": "PostgreSQL",
  "Deployment Option": "Single-AZ",
  PricePerUnit: "0.4500000000",
  usageType: "InstanceUsage:db.r6g.xl",
};
const EXTENDED = {
  TermType: "OnDemand",
  Unit: "vCPU-hour",
  "Database Engine": "PostgreSQL",
  PricePerUnit: "0.1000000000",
  usageType: "ExtendedSupport:Yr1-Yr2:PostgreSQL13",
};
const YEAR3 = {
  ...EXTENDED,
  usageType: "EUW3-ExtendedSupport:Yr3:PostgreSQL13",
  PricePerUnit: "0.2",
};
const BACKUP = {
  TermType: "OnDemand",
  Unit: "GB-Mo",
  "Database Engine": "Any",
  PricePerUnit: "0.0950000000",
  usageType: "RDS:ChargedBackupUsage",
};

function build(rows: Record<string, string>[]) {
  const builder = new RegionPriceBuilder("us-east-1");
  for (const row of rows) builder.add(row);
  return builder.finish();
}

describe("parseCsvLine", () => {
  it("keeps commas and escaped quotes inside quoted fields", () => {
    expect(parseCsvLine('"a","b, c","say ""hi""",""')).toEqual(["a", "b, c", 'say "hi"', ""]);
  });
});

describe("RegionPriceBuilder", () => {
  it("collects compute, Extended Support and backup prices", () => {
    const { prices, vcpu } = build([COMPUTE, EXTENDED, YEAR3, BACKUP]);
    expect(prices.extendedSupport).toEqual([0.1, 0.2]);
    expect(prices.backupGbMonth).toBe(0.095);
    expect(prices.classes["db.r6g.xlarge"]).toEqual([null, null, 0.45, null, null, null]);
    expect(vcpu).toEqual({ "db.r6g.xlarge": 4 });
  });

  it("ignores reserved terms and Aurora", () => {
    const { prices } = build([
      { ...COMPUTE, TermType: "Reserved" },
      { ...COMPUTE, "Database Engine": "Aurora PostgreSQL" },
      { ...EXTENDED, "Database Engine": "Aurora PostgreSQL", PricePerUnit: "9" },
    ]);
    expect(prices).toEqual({ extendedSupport: null, backupGbMonth: null, classes: {} });
  });

  it("fails when two prices conflict for the same item", () => {
    expect(() => build([COMPUTE, { ...COMPUTE, PricePerUnit: "0.5" }])).toThrow(/conflicting/i);
  });

  it("fails when majors stop sharing one Extended Support rate", () => {
    const other = { ...EXTENDED, usageType: "ExtendedSupport:Yr1-Yr2:MySQL8.0", PricePerUnit: "1" };
    expect(() => build([EXTENDED, { ...other, "Database Engine": "MySQL" }])).toThrow(
      /conflicting/i,
    );
  });
});
