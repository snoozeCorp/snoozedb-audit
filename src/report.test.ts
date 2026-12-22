import { describe, expect, it } from "vitest";
import { db, NOW, scanResult } from "./fixtures.js";
import { loadPrices } from "./prices.js";
import { buildReport } from "./report.js";

const prices = loadPrices();
const build = (overrides: Parameters<typeof scanResult>[0], extended = true) =>
  buildReport({ scan: scanResult(overrides), prices, now: NOW, extended });
const saving = 0.45 * 730 * (113 / 168);

describe("buildReport", () => {
  it("adds exact amounts and keeps estimates, bounds and projections apart", () => {
    const { summary } = build({
      instances: [db({ id: "orders-dev", engineVersion: "12.22", multiAz: false })],
      snapshots: [
        {
          id: "s",
          region: "us-east-1",
          sourceInstanceId: "gone",
          sourceResourceId: "db-GONE",
          copiedFromRegion: null,
          allocatedGb: 100,
        },
      ],
      addresses: [{ id: "1.2.3.4", region: "us-east-1" }],
      volumes: [
        { id: "vol-1", region: "us-east-1", type: "gp3", sizeGb: 100 },
        { id: "vol-2", region: "eu-west-3", type: "gp3", sizeGb: 100 },
      ],
    });
    expect(summary.monthlyUsd).toBeCloseTo(292 + saving + 3.65 + 8, 6);
    expect(summary.annualUsd).toBeCloseTo(summary.monthlyUsd * 12, 6);
    expect(summary.snapshotsMaxMonthlyUsd).toBeCloseTo(9.5, 6);
    expect(summary.volumesEstimatedMonthlyUsd).toBeCloseTo(8, 6);
    expect(summary.projection?.monthlyUsd).toBeCloseTo(584, 6);
  });

  it("counts unknown amounts as excluded, but not reviews", () => {
    const { summary } = build({
      instances: [
        db({ id: "a", engineVersion: "13.9", instanceClass: "db.zz9.large" }),
        db({ id: "b-dev", engine: "oracle-se2" }),
        db({ id: "c", multiAz: false }),
      ],
      volumes: [{ id: "vol-1", region: "us-east-1", type: "gp9", sizeGb: 1 }],
    });
    expect(summary).toMatchObject({ monthlyUsd: 0, excludedCount: 3 });
  });

  it("counts cluster members as not analyzed", () => {
    const { summary } = build({ instances: [db({ inCluster: true, engine: "aurora-mysql" })] });
    expect(summary.clusterInstanceCount).toBe(1);
  });

  it("is null for check 4 when it was not requested", () => {
    const report = build({}, false);
    expect(report.addresses).toBeNull();
    expect(report.volumes).toBeNull();
    expect(report.complete).toBe(true);
  });

  it("is incomplete when a call failed", () => {
    const issue = { region: "us-east-1", action: "rds:DescribeDBSnapshots", message: "denied" };
    expect(build({ issues: [issue] }).complete).toBe(false);
  });
});
