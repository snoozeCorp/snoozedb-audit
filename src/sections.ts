import type { ExtendedSupportFinding } from "./extended-support.js";
import type { Report } from "./report.js";
import type { SchedulingFinding } from "./scheduling.js";
import type { SnapshotFinding } from "./storage.js";
import { plural, usd } from "./text.js";

/** A titled table with notes, shared by the terminal and Markdown formats. */
export interface Section {
  title: string;
  headers: string[];
  rows: string[][];
  notes: string[];
}

export function classLabel(finding: { instanceClass: string; multiAz: boolean }): string {
  return `${finding.instanceClass}${finding.multiAz ? " Multi-AZ" : ""}`;
}

function currentCharge(finding: ExtendedSupportFinding): string {
  if (finding.status === "not-analyzed") return "not analyzed";
  const amount = usd(finding.currentMonthlyUsd);
  if (finding.status !== "not-running") return amount;
  return `${amount} (${finding.dbStatus}, ${usd(finding.runningMonthlyUsd)} if running)`;
}

function whatIsNext(finding: ExtendedSupportFinding): string {
  if (finding.supportEndsOn) return `opted out: AWS upgrades it after ${finding.supportEndsOn}`;
  const parts: string[] = [];
  if (finding.next) parts.push(`${usd(finding.next.monthlyUsd)} from ${finding.next.date}`);
  if (finding.extendedSupportEndsOn) {
    parts.push(`Extended Support ends ${finding.extendedSupportEndsOn}`);
  }
  return parts.join("; ") || "-";
}

function extendedSupportSection(findings: readonly ExtendedSupportFinding[]): Section {
  return {
    title: "RDS Extended Support",
    headers: ["Instance", "Region", "Engine", "Class", "vCPU", "Now / month", "Next"],
    rows: findings.map((finding) => [
      finding.id,
      finding.region,
      `${finding.engine} ${finding.engineVersion}`,
      classLabel(finding),
      finding.vcpu === null ? "unknown" : String(finding.vcpu),
      currentCharge(finding),
      whatIsNext(finding),
    ]),
    notes: ["vCPU x regional rate x 730 hours. A Multi-AZ standby is billed too."],
  };
}

function schedulingSection(findings: readonly SchedulingFinding[]): Section {
  return {
    title: "Off-hours scheduling, non-production RDS",
    headers: ["Instance", "Region", "Engine", "Class", "Saving / month"],
    rows: findings.map((finding) => [
      finding.id,
      finding.region,
      finding.engine,
      classLabel(finding),
      finding.status === "review" ? "to review: is it production?" : usd(finding.monthlySavingUsd),
    ]),
    notes: [
      "On-demand compute saved by running Monday to Friday 08:00-19:00 only (67.3%).",
      "Reserved Instances reduce the real saving.",
    ],
  };
}

export function snapshotSource(finding: SnapshotFinding): string {
  const copied = finding.copiedFromRegion ? ` (copied from ${finding.copiedFromRegion})` : "";
  return `${finding.sourceInstanceId}${copied}`;
}

function snapshotSection(findings: readonly SnapshotFinding[]): Section {
  return {
    title: "Orphaned manual RDS snapshots",
    headers: ["Snapshot", "Region", "Missing instance", "Allocated", "Cost / month"],
    rows: findings.map((finding) => [
      finding.id,
      finding.region,
      snapshotSource(finding),
      `${finding.allocatedGb} GB`,
      finding.maxMonthlyUsd === null ? "unknown" : `up to ${usd(finding.maxMonthlyUsd)}`,
    ]),
    notes: [
      "Upper bound: AWS bills the stored size, which can be smaller than the allocated size.",
    ],
  };
}

function networkSection(report: Report): Section {
  const addresses = report.addresses ?? [];
  const volumes = report.volumes ?? [];
  const rows = [
    ...addresses.map(({ id, region, monthlyUsd }) => [id, region, "Elastic IP", usd(monthlyUsd)]),
    ...volumes.map((volume) => [
      volume.id,
      volume.region,
      `EBS ${volume.type}, ${volume.sizeGb} GB`,
      `${volume.estimated && volume.monthlyUsd !== null ? "about " : ""}${usd(volume.monthlyUsd)}`,
    ]),
  ];
  const notes = volumes.some((volume) => volume.estimated)
    ? ['"About" amounts use the us-east-1 price.']
    : [];
  return {
    title: "Unassociated Elastic IPs and unattached EBS volumes",
    headers: ["Resource", "Region", "Type", "Cost / month"],
    rows,
    notes,
  };
}

export function findingSections(report: Report): Section[] {
  return [
    extendedSupportSection(report.extendedSupport),
    schedulingSection(report.scheduling),
    snapshotSection(report.snapshots),
    networkSection(report),
  ].filter((section) => section.rows.length > 0);
}

export function totalLines(report: Report): string[] {
  const { summary } = report;
  const lines = [
    `Extended Support today: ${usd(summary.extendedSupportMonthlyUsd)}`,
    `Off-hours scheduling: ${usd(summary.schedulingMonthlyUsd)}`,
  ];
  if (report.addresses) {
    lines.push(`Elastic IPs and EBS volumes: ${usd(summary.networkAndVolumesMonthlyUsd)}`);
  }
  return lines;
}

export function notAnalyzedLines({ summary }: Report): string[] {
  if (summary.clusterInstanceCount === 0) return [];
  const count = plural(summary.clusterInstanceCount, "Aurora or Multi-AZ DB cluster instance");
  return [`${count} not analyzed`];
}

export function issueLines(report: Report): string[] {
  return report.issues.map(({ region, action, message }) => `${region} ${action}: ${message}`);
}

/** Everything the total leaves out, so nothing disappears silently. */
export function outsideTotalLines(report: Report): string[] {
  const { summary } = report;
  const { projection } = summary;
  const lines: string[] = [];
  if (projection) {
    lines.push(
      `Extended Support from ${projection.date}: ${usd(projection.monthlyUsd)} / month, ` +
        "if nothing is upgraded",
    );
    if (projection.unknownCount > 0) {
      lines.push(`${plural(projection.unknownCount, "instance")} missing from that projection`);
    }
  }
  if (summary.snapshotsMaxMonthlyUsd > 0) {
    lines.push(`Orphaned snapshots: up to ${usd(summary.snapshotsMaxMonthlyUsd)} / month`);
  }
  if (summary.volumesEstimatedMonthlyUsd > 0) {
    lines.push(
      `EBS volumes outside us-east-1: about ${usd(summary.volumesEstimatedMonthlyUsd)} / month`,
    );
  }
  if (summary.excludedCount > 0) {
    lines.push(`${plural(summary.excludedCount, "finding")} with an unknown price`);
  }
  return [...lines, ...notAnalyzedLines(report)];
}
