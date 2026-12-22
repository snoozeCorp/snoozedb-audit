import { describe, expect, it } from "vitest";
import { backupGbMonth, computeHourly, extendedRates, loadPrices, rdsVcpu } from "./prices.js";

const prices = loadPrices();
const instance = { engine: "postgres", instanceClass: "db.r6g.xlarge", multiAz: false };

describe("embedded price list", () => {
  it("matches the AWS list for us-east-1 and eu-west-3", () => {
    expect(rdsVcpu(prices, "db.r6g.xlarge")).toBe(4);
    expect(computeHourly(prices, { ...instance, region: "us-east-1" })).toBe(0.45);
    expect(computeHourly(prices, { ...instance, region: "us-east-1", multiAz: true })).toBe(0.899);
    expect(computeHourly(prices, { ...instance, region: "eu-west-3", engine: "mysql" })).toBe(0.5);
    expect(extendedRates(prices, "us-east-1")).toEqual({ years1to2: 0.1, year3: 0.2 });
    expect(extendedRates(prices, "eu-west-3")).toEqual({ years1to2: 0.118, year3: 0.235 });
    expect(backupGbMonth(prices, "us-east-1")).toBe(0.095);
    expect(backupGbMonth(prices, "eu-west-3")).toBe(0.1);
  });

  it("returns null for anything it does not know", () => {
    expect(rdsVcpu(prices, "db.nope.large")).toBeNull();
    expect(rdsVcpu(prices, "constructor")).toBeNull();
    expect(computeHourly(prices, { ...instance, region: "xx-none-1" })).toBeNull();
    expect(
      computeHourly(prices, { ...instance, region: "us-east-1", engine: "oracle-ee" }),
    ).toBeNull();
    expect(extendedRates(prices, "xx-none-1")).toBeNull();
    expect(backupGbMonth(prices, "xx-none-1")).toBeNull();
  });
});
