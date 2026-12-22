import { describe, expect, it } from "vitest";
import { db } from "./fixtures.js";
import { loadPrices } from "./prices.js";
import { checkAddresses, checkSnapshots, checkVolumes } from "./storage.js";

const prices = loadPrices();
const snapshot = {
  id: "final",
  region: "us-east-1",
  sourceInstanceId: "gone",
  sourceResourceId: "db-GONE",
  copiedFromRegion: null,
  allocatedGb: 100,
};

describe("checkSnapshots", () => {
  it("prices orphans at the regional backup rate", () => {
    const [finding] = checkSnapshots([snapshot], [db()], prices);
    expect(finding?.maxMonthlyUsd).toBeCloseTo(9.5, 6);
    const [paris] = checkSnapshots([{ ...snapshot, region: "eu-west-3" }], [], prices);
    expect(paris?.maxMonthlyUsd).toBeCloseTo(10, 6);
  });

  it("keeps snapshots whose instance exists in the same region only", () => {
    const existing = db({ id: "gone" });
    const paris = { region: "eu-west-3" };
    expect(
      checkSnapshots([{ ...snapshot, ...paris }], [{ ...existing, ...paris }], prices),
    ).toEqual([]);
    expect(checkSnapshots([snapshot], [existing], prices)).toEqual([]);
    expect(checkSnapshots([snapshot], [{ ...existing, region: "eu-west-1" }], prices)).toHaveLength(
      1,
    );
  });

  it("recognizes a renamed instance by its resource ID", () => {
    const renamed = db({ id: "orders-new", resourceId: "db-GONE" });
    expect(checkSnapshots([snapshot], [renamed], prices)).toEqual([]);
    const unidentified = { ...snapshot, sourceResourceId: "" };
    expect(checkSnapshots([unidentified], [db({ resourceId: "" })], prices)).toHaveLength(1);
  });

  it("does not guess a price for an unknown region", () => {
    const [finding] = checkSnapshots([{ ...snapshot, region: "xx-none-1" }], [], prices);
    expect(finding?.maxMonthlyUsd).toBeNull();
  });
});

describe("network and volumes", () => {
  it("prices an idle address at $3.65 a month", () => {
    expect(checkAddresses([{ id: "1.2.3.4", region: "us-east-1" }])[0]?.monthlyUsd).toBeCloseTo(
      3.65,
      6,
    );
  });

  it("marks volume prices outside us-east-1 as estimates", () => {
    const volume = { id: "vol-1", region: "us-east-1", type: "gp3", sizeGb: 100 };
    expect(checkVolumes([volume])[0]).toMatchObject({ estimated: false });
    expect(checkVolumes([volume])[0]?.monthlyUsd).toBeCloseTo(8, 6);
    expect(checkVolumes([{ ...volume, region: "eu-west-3" }])[0]?.estimated).toBe(true);
    expect(checkVolumes([{ ...volume, type: "gp9" }])[0]?.monthlyUsd).toBeNull();
  });
});
