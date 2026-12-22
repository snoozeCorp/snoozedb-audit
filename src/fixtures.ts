import type { DbInstance, ScanResult } from "./types.js";

export const NOW = new Date("2026-12-22T12:00:00Z");

export function db(overrides: Partial<DbInstance> = {}): DbInstance {
  return {
    id: "orders",
    region: "us-east-1",
    engine: "postgres",
    engineVersion: "17.2",
    instanceClass: "db.r6g.xlarge",
    multiAz: true,
    status: "available",
    resourceId: "db-ORDERS",
    inCluster: false,
    extendedSupportDisabled: false,
    hasReplication: false,
    tags: {},
    ...overrides,
  };
}

export function scanResult(overrides: Partial<ScanResult> = {}): ScanResult {
  return {
    regions: ["us-east-1"],
    instances: [],
    snapshots: [],
    addresses: [],
    volumes: [],
    issues: [],
    ...overrides,
  };
}
