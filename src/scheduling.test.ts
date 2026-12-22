import { describe, expect, it } from "vitest";
import { db } from "./fixtures.js";
import { loadPrices } from "./prices.js";
import { checkScheduling, classifyEnvironment, SAVED_SHARE } from "./scheduling.js";

const prices = loadPrices();
const check = (overrides: Parameters<typeof db>[0]) =>
  checkScheduling([db({ multiAz: false, ...overrides })], prices)[0];

describe("classifyEnvironment", () => {
  it.each([
    ["orders-dev", "non-prod"],
    ["dev2", "non-prod"],
    ["qa_reports", "non-prod"],
    ["preprod", "non-prod"],
    ["pre-prod-db", "non-prod"],
    ["non-prod", "non-prod"],
    ["nonproduction", "non-prod"],
    ["app_non_prod", "non-prod"],
    ["app_pre_prod", "non-prod"],
    ["prod-test", "prod"],
    ["live-orders", "prod"],
    ["prod2", "prod"],
    ["latest", "unknown"],
    ["devices", "unknown"],
    ["olive", "unknown"],
    ["reproduction", "unknown"],
  ])("classifies %s as %s", (id, expected) => {
    expect(classifyEnvironment(id, {})).toBe(expected);
  });

  it("reads the environment tags, whatever the key case, and only those", () => {
    expect(classifyEnvironment("orders", { Environment: "Staging" })).toBe("non-prod");
    expect(classifyEnvironment("orders", { ENV: "Production" })).toBe("prod");
    expect(classifyEnvironment("orders", { team: "test" })).toBe("unknown");
  });

  it("lets a prod word win over a non-prod word", () => {
    expect(classifyEnvironment("orders-dev", { env: "prod" })).toBe("prod");
  });
});

describe("checkScheduling", () => {
  it("saves 67.3% of on-demand compute", () => {
    expect(SAVED_SHARE).toBeCloseTo(0.673, 3);
    const finding = check({ id: "orders-dev" });
    expect(finding?.status).toBe("candidate");
    expect(finding?.monthlySavingUsd).toBeCloseTo(0.45 * 730 * (113 / 168), 6);
  });

  it("uses the Multi-AZ price", () => {
    const finding = check({ id: "orders-dev", multiAz: true });
    expect(finding?.monthlySavingUsd).toBeCloseTo(0.899 * 730 * (113 / 168), 6);
  });

  it("asks for a review of an unnamed Single-AZ instance, without an amount", () => {
    expect(check({})).toMatchObject({ status: "review", monthlySavingUsd: null });
    expect(check({ multiAz: true })).toBeUndefined();
  });

  it("leaves other engines unpriced", () => {
    expect(check({ id: "dev", engine: "oracle-se2" })).toMatchObject({
      status: "candidate",
      monthlySavingUsd: null,
    });
  });

  it("skips what cannot be stopped or gains nothing", () => {
    expect(check({ id: "orders-prod" })).toBeUndefined();
    expect(check({ id: "dev", status: "stopped" })).toBeUndefined();
    expect(check({ id: "dev", status: "failed" })).toBeUndefined();
    expect(check({ id: "dev", hasReplication: true })).toBeUndefined();
    expect(check({ id: "dev", inCluster: true })).toBeUndefined();
    expect(check({ id: "dev", engine: "sqlserver-se", multiAz: true })).toBeUndefined();
    expect(check({ id: "dev", engine: "sqlserver-se" })).toBeDefined();
  });
});
