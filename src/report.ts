import {
  checkExtendedSupport,
  projectFleet,
  type ExtendedSupportFinding,
  type FleetProjection,
} from "./extended-support.js";
import type { PriceTable } from "./prices.js";
import { checkScheduling, type SchedulingFinding } from "./scheduling.js";
import {
  checkAddresses,
  checkSnapshots,
  checkVolumes,
  type AddressFinding,
  type SnapshotFinding,
  type VolumeFinding,
} from "./storage.js";
import type { ScanIssue, ScanResult } from "./types.js";

export interface Summary {
  /** Exact amounts only. Snapshots, EBS estimates and the projection are not included. */
  monthlyUsd: number;
  annualUsd: number;
  extendedSupportMonthlyUsd: number;
  schedulingMonthlyUsd: number;
  networkAndVolumesMonthlyUsd: number;
  snapshotsMaxMonthlyUsd: number;
  volumesEstimatedMonthlyUsd: number;
  /** Findings left out of every amount because their price is unknown. */
  excludedCount: number;
  /** Aurora and Multi-AZ DB cluster members, which are not analyzed. */
  clusterInstanceCount: number;
  projection: FleetProjection | null;
}

export interface Report {
  schemaVersion: 1;
  generatedAt: string;
  priceListDate: string;
  currency: "USD";
  regions: string[];
  /** False when an AWS call failed, so totals are partial. */
  complete: boolean;
  summary: Summary;
  extendedSupport: ExtendedSupportFinding[];
  scheduling: SchedulingFinding[];
  snapshots: SnapshotFinding[];
  /** Null unless --extended was used. */
  addresses: AddressFinding[] | null;
  volumes: VolumeFinding[] | null;
  issues: ScanIssue[];
}

type Findings = Pick<
  Report,
  "extendedSupport" | "scheduling" | "snapshots" | "addresses" | "volumes"
>;

function sum(amounts: readonly (number | null)[]): number {
  return amounts.reduce<number>((total, amount) => total + (amount ?? 0), 0);
}

function summarize(findings: Findings): Omit<Summary, "clusterInstanceCount" | "projection"> {
  const { extendedSupport, scheduling, snapshots } = findings;
  const volumes = findings.volumes ?? [];
  const surcharges = extendedSupport
    .filter(({ status }) => status !== "not-analyzed")
    .map((finding) => finding.currentMonthlyUsd);
  const savings = scheduling
    .filter(({ status }) => status === "candidate")
    .map((finding) => finding.monthlySavingUsd);
  const snapshotCosts = snapshots.map((finding) => finding.maxMonthlyUsd);
  const volumeCosts = (estimated: boolean) =>
    volumes.filter((volume) => volume.estimated === estimated).map((volume) => volume.monthlyUsd);
  const exactNetwork = [
    ...(findings.addresses ?? []).map((address) => address.monthlyUsd),
    ...volumeCosts(false),
  ];
  const exact = [...surcharges, ...savings, ...exactNetwork];
  const all = [...exact, ...snapshotCosts, ...volumeCosts(true)];
  return {
    monthlyUsd: sum(exact),
    annualUsd: sum(exact) * 12,
    extendedSupportMonthlyUsd: sum(surcharges),
    schedulingMonthlyUsd: sum(savings),
    networkAndVolumesMonthlyUsd: sum(exactNetwork),
    snapshotsMaxMonthlyUsd: sum(snapshotCosts),
    volumesEstimatedMonthlyUsd: sum(volumeCosts(true)),
    excludedCount: all.filter((amount) => amount === null).length,
  };
}

export function buildReport(input: {
  scan: ScanResult;
  prices: PriceTable;
  now: Date;
  extended: boolean;
}): Report {
  const { scan, prices, now, extended } = input;
  const findings: Findings = {
    extendedSupport: checkExtendedSupport(scan.instances, prices, now),
    scheduling: checkScheduling(scan.instances, prices),
    snapshots: checkSnapshots(scan.snapshots, scan.instances, prices),
    addresses: extended ? checkAddresses(scan.addresses) : null,
    volumes: extended ? checkVolumes(scan.volumes) : null,
  };
  return {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    priceListDate: prices.publishedAt.slice(0, 10),
    currency: "USD",
    regions: scan.regions,
    complete: scan.issues.length === 0,
    summary: {
      ...summarize(findings),
      clusterInstanceCount: scan.instances.filter((db) => db.inCluster).length,
      projection: projectFleet(scan.instances, prices, now),
    },
    ...findings,
    issues: scan.issues,
  };
}
