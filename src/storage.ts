import { backupGbMonth, type PriceTable } from "./prices.js";
import {
  HOURS_PER_MONTH,
  type DbInstance,
  type DbSnapshot,
  type UnassociatedAddress,
  type UnattachedVolume,
} from "./types.js";

/** Public IPv4 address, all regions: https://aws.amazon.com/vpc/pricing/ */
const PUBLIC_IPV4_HOURLY_USD = 0.005;
/** EBS storage per GB-month, us-east-1: https://aws.amazon.com/ebs/pricing/ */
const EBS_REGION = "us-east-1";
const EBS_GB_MONTH_USD: ReadonlyMap<string, number> = new Map([
  ["gp2", 0.1],
  ["gp3", 0.08],
  ["io1", 0.125],
  ["io2", 0.125],
  ["st1", 0.045],
  ["sc1", 0.015],
  ["standard", 0.05],
]);

export interface SnapshotFinding extends DbSnapshot {
  /** Upper bound: AWS bills the stored size, which its API does not return. */
  maxMonthlyUsd: number | null;
}

export interface AddressFinding extends UnassociatedAddress {
  monthlyUsd: number;
}

export interface VolumeFinding extends UnattachedVolume {
  monthlyUsd: number | null;
  /** True outside us-east-1, whose price is used everywhere. */
  estimated: boolean;
}

const instanceKey = (region: string, id: string) => `${region}/${id}`;

/** Manual snapshots whose source instance no longer exists in their region. */
export function checkSnapshots(
  snapshots: readonly DbSnapshot[],
  instances: readonly DbInstance[],
  prices: PriceTable,
): SnapshotFinding[] {
  const names = new Set(instances.map((db) => instanceKey(db.region, db.id)));
  const resources = new Set(instances.map((db) => db.resourceId).filter(Boolean));
  const findings: SnapshotFinding[] = [];
  for (const snapshot of snapshots) {
    if (names.has(instanceKey(snapshot.region, snapshot.sourceInstanceId))) continue;
    if (resources.has(snapshot.sourceResourceId)) continue;
    const price = backupGbMonth(prices, snapshot.region);
    const maxMonthlyUsd = price === null ? null : price * snapshot.allocatedGb;
    findings.push({ ...snapshot, maxMonthlyUsd });
  }
  return findings;
}

export function checkAddresses(addresses: readonly UnassociatedAddress[]): AddressFinding[] {
  const monthlyUsd = PUBLIC_IPV4_HOURLY_USD * HOURS_PER_MONTH;
  return addresses.map((address) => ({ ...address, monthlyUsd }));
}

export function checkVolumes(volumes: readonly UnattachedVolume[]): VolumeFinding[] {
  return volumes.map((volume) => {
    const price = EBS_GB_MONTH_USD.get(volume.type);
    return {
      ...volume,
      monthlyUsd: price === undefined ? null : price * volume.sizeGb,
      estimated: volume.region !== EBS_REGION,
    };
  });
}
