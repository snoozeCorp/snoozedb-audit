import { describe, expect, it } from "vitest";
import { checkExtendedSupport, majorVersion, projectFleet } from "./extended-support.js";
import { db, NOW } from "./fixtures.js";
import { loadPrices } from "./prices.js";

const prices = loadPrices();
const at = (iso: string) => new Date(iso);
const check = (overrides: Parameters<typeof db>[0], now = NOW) =>
  checkExtendedSupport([db(overrides)], prices, now)[0];

const project = (list: Parameters<typeof db>[0][]) => projectFleet(list.map(db), prices, NOW);

describe("majorVersion", () => {
  it("uses two parts for MySQL and one for PostgreSQL", () => {
    expect(majorVersion("mysql", "5.7.44-rds.20240408")).toBe("5.7");
    expect(majorVersion("postgres", "12.22-rds.20250220")).toBe("12");
  });
});

describe("checkExtendedSupport", () => {
  it("charges db.r6g.xlarge Multi-AZ $584 in years 1-2 and $1,168 in year 3", () => {
    const finding = check({ engineVersion: "12.22" });
    expect(finding).toMatchObject({ status: "charged", vcpu: 4 });
    expect(finding?.currentMonthlyUsd).toBeCloseTo(584, 6);
    expect(finding?.next?.date).toBe("2027-03-01");
    expect(finding?.next?.monthlyUsd).toBeCloseTo(1168, 6);
  });

  it("halves the charge for Single-AZ and uses the regional rate", () => {
    const finding = check({ engineVersion: "13.9", multiAz: false, region: "eu-west-3" });
    expect(finding?.currentMonthlyUsd).toBeCloseTo(4 * 0.118 * 730, 6);
  });

  it.each([
    ["2027-02-28T23:59:59Z", 584],
    ["2027-03-01T00:00:00Z", 1168],
    ["2027-03-02T00:00:00Z", 1168],
  ])("applies the PostgreSQL 12 year 3 rate from its first day (%s)", (now, expected) => {
    expect(check({ engineVersion: "12.22" }, at(now))?.currentMonthlyUsd).toBeCloseTo(expected, 6);
  });

  it.each([
    ["2026-07-31T23:59:59Z", "upcoming", 0],
    ["2026-08-01T00:00:00Z", "charged", 584],
    ["2026-08-02T00:00:00Z", "charged", 584],
  ])("starts MySQL 8.0 billing on 1 August 2026 (%s)", (now, status, expected) => {
    const finding = check({ engine: "mysql", engineVersion: "8.0.40" }, at(now));
    expect(finding?.status).toBe(status);
    expect(finding?.currentMonthlyUsd).toBeCloseTo(expected, 6);
  });

  it("lists PostgreSQL 14 within 180 days of its first charge, not before", () => {
    expect(check({ engineVersion: "14.15" })?.next).toMatchObject({ date: "2027-03-01" });
    expect(check({ engineVersion: "14.15" }, at("2026-09-01T00:00:00Z"))).toBeUndefined();
    expect(check({ engineVersion: "14.15" }, at("2026-09-02T00:00:00Z"))?.status).toBe("upcoming");
  });

  it.each(["stopped", "failed"])(
    "does not charge a %s instance, but shows its running cost",
    (status) => {
      const finding = check({ engineVersion: "13.9", status });
      expect(finding).toMatchObject({ status: "not-running", dbStatus: status });
      expect(finding?.currentMonthlyUsd).toBe(0);
      expect(finding?.runningMonthlyUsd).toBeCloseTo(584, 6);
    },
  );

  it("does not charge an instance that opted out", () => {
    const finding = check({ engineVersion: "14.15", extendedSupportDisabled: true });
    expect(finding).toMatchObject({ status: "opted-out", currentMonthlyUsd: 0, next: null });
    expect(finding?.supportEndsOn).toBe("2027-02-28");
  });

  it("keeps an unknown class or region unknown instead of free", () => {
    expect(check({ engineVersion: "13.9", instanceClass: "db.zz9.large" })).toMatchObject({
      status: "charged",
      currentMonthlyUsd: null,
    });
    expect(check({ engineVersion: "13.9", region: "xx-none-1" })?.currentMonthlyUsd).toBeNull();
  });

  it("shows the end of Extended Support when it is near", () => {
    expect(check({ engineVersion: "11.22" })?.extendedSupportEndsOn).toBe("2027-03-31");
    expect(check({ engineVersion: "12.22" })?.extendedSupportEndsOn).toBeNull();
  });

  it("does not analyze majors older than the calendar or past Extended Support", () => {
    expect(check({ engineVersion: "9.6.24" })?.status).toBe("not-analyzed");
    expect(check({ engineVersion: "11.22" }, at("2027-03-31T12:00:00Z"))?.status).toBe("charged");
    expect(check({ engineVersion: "11.22" }, at("2027-04-01T00:00:00Z"))?.status).toBe(
      "not-analyzed",
    );
  });

  it("ignores newer majors, other engines and clusters", () => {
    expect(check({ engineVersion: "18.1" })).toBeUndefined();
    expect(check({ engine: "mariadb", engineVersion: "10.6.20" })).toBeUndefined();
    expect(check({ engine: "aurora-postgresql", engineVersion: "13.9" })).toBeUndefined();
    expect(check({ engineVersion: "13.9", inCluster: true })).toBeUndefined();
  });
});

describe("projectFleet", () => {
  it("totals the fleet at the earliest increase", () => {
    const result = project([
      { engineVersion: "12.22" },
      { engineVersion: "13.9" },
      { engineVersion: "14.15" },
    ]);
    expect(result?.date).toBe("2027-03-01");
    expect(result?.monthlyUsd).toBeCloseTo(1168 + 584 + 584, 6);
  });

  it("ignores stopped and opted-out instances", () => {
    expect(
      project([
        { engineVersion: "12.22", status: "stopped" },
        { engineVersion: "14.15", extendedSupportDisabled: true },
      ]),
    ).toBeNull();
  });

  it("finds the earliest increase beyond the notice period", () => {
    const fleet = [{ engine: "mysql", engineVersion: "8.0.40" }, { engineVersion: "15.10" }];
    expect(project(fleet)?.date).toBe("2028-03-01");
  });

  it("is null when no increase is left", () => {
    expect(project([{ engineVersion: "11.22" }])).toBeNull();
  });
});
