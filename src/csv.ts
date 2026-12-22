import type { Report } from "./report.js";
import { classLabel, issueLines, notAnalyzedLines, snapshotSource } from "./sections.js";
import { csvField, plain } from "./text.js";

const HEADER =
  "check,region,resource,details,status,monthly_usd,in_total,next_date,next_monthly_usd";

interface CsvRow {
  check: string;
  region: string;
  id: string;
  details: string;
  status: string;
  monthlyUsd: number | null;
  inTotal: boolean;
  next?: { date: string; monthlyUsd: number | null } | null;
}

function amount(value: number | null | undefined): string {
  return value?.toFixed(2) ?? "";
}

function line(row: CsvRow): string {
  return [
    row.check,
    row.region,
    row.id,
    row.details,
    row.status,
    amount(row.monthlyUsd),
    String(row.inTotal && row.monthlyUsd !== null),
    row.next?.date ?? "",
    amount(row.next?.monthlyUsd),
  ]
    .map(csvField)
    .join(",");
}

function rows(report: Report): CsvRow[] {
  return [
    ...report.extendedSupport.map((finding) => ({
      check: "extended-support",
      region: finding.region,
      id: finding.id,
      details: `${finding.engine} ${finding.engineVersion} ${classLabel(finding)}`,
      status: finding.status,
      monthlyUsd: finding.currentMonthlyUsd,
      inTotal: true,
      next: finding.next,
    })),
    ...report.scheduling.map((finding) => ({
      check: "scheduling",
      region: finding.region,
      id: finding.id,
      details: `${finding.engine} ${classLabel(finding)}`,
      status: finding.status,
      monthlyUsd: finding.monthlySavingUsd,
      inTotal: true,
    })),
    ...report.snapshots.map((finding) => ({
      check: "snapshot",
      region: finding.region,
      id: finding.id,
      details: `${finding.allocatedGb} GB from ${snapshotSource(finding)}`,
      status: "upper-bound",
      monthlyUsd: finding.maxMonthlyUsd,
      inTotal: false,
    })),
    ...(report.addresses ?? []).map((finding) => ({
      check: "elastic-ip",
      region: finding.region,
      id: finding.id,
      details: "",
      status: "unassociated",
      monthlyUsd: finding.monthlyUsd,
      inTotal: true,
    })),
    ...(report.volumes ?? []).map((finding) => ({
      check: "ebs-volume",
      region: finding.region,
      id: finding.id,
      details: `${finding.type} ${finding.sizeGb} GB`,
      status: finding.estimated ? "estimate" : "unattached",
      monthlyUsd: finding.monthlyUsd,
      inTotal: !finding.estimated,
    })),
  ];
}

/** What the CSV rows cannot hold, for stderr. */
export function csvNotices(report: Report): string {
  const issues = issueLines(report).map((issue) => `INCOMPLETE SCAN: ${issue}`);
  const lines = [`AWS prices of ${report.priceListDate}`, ...notAnalyzedLines(report), ...issues];
  return `${lines.map(plain).join("\n")}\n`;
}

export function renderCsv(report: Report): string {
  return `${[HEADER, ...rows(report).map(line)].join("\n")}\n`;
}
