import { renderCsv } from "./csv.js";
import type { Report } from "./report.js";
import {
  findingSections,
  issueGroups,
  issueLines,
  outsideTotalLines,
  totalLines,
  type Section,
} from "./sections.js";
import { markdownCell, plain, plural, usd } from "./text.js";

export const FORMATS = ["table", "json", "markdown", "csv"] as const;
export type Format = (typeof FORMATS)[number];

export const CTA =
  "Automate off-hours sleep & Slack wake-up for non-prod AWS: https://snoozedb.com";

const MAX_LISTED_REGIONS = 3;

function scope(report: Report): string {
  const { regions } = report;
  const place =
    regions.length > MAX_LISTED_REGIONS ? plural(regions.length, "region") : regions.join(", ");
  return `${place} | ${report.generatedAt.slice(0, 10)} | AWS prices of ${report.priceListDate}`;
}

function totalLine(report: Report): string {
  const { monthlyUsd, annualUsd } = report.summary;
  return `${usd(monthlyUsd)} / month, ${usd(annualUsd)} / year`;
}

function alignedTable({ headers, rows }: Section): string[] {
  const cells = [headers.map((header) => header.toUpperCase()), ...rows].map((row) =>
    row.map(plain),
  );
  const widths = headers.map((_, column) =>
    Math.max(...cells.map((row) => row[column]?.length ?? 0)),
  );
  return cells.map((row) =>
    row
      .map((cell, column) => cell.padEnd(widths[column] ?? 0))
      .join("  ")
      .trimEnd(),
  );
}

function renderTable(report: Report): string[] {
  const sections = findingSections(report);
  const outside = outsideTotalLines(report);
  const lines = [`snoozedb-audit | ${scope(report)}`, ""];
  for (const section of sections) {
    lines.push(section.title, ...alignedTable(section), ...section.notes, "");
  }
  if (sections.length > 0) {
    lines.push(`TOTAL: ${totalLine(report)}`, ...totalLines(report).map((line) => `  ${line}`), "");
  } else if (report.complete) {
    lines.push("No waste found.", "");
  }
  if (outside.length > 0) {
    lines.push("Not in the total:", ...outside.map((line) => `  ${line}`), "");
  }
  if (!report.complete) {
    const issues = issueGroups(report).flatMap(({ message, regions, actions }) => [
      `  ${plain(message)}`,
      `    Regions: ${regions.join(", ")}`,
      `    Actions: ${actions.join(", ")}`,
    ]);
    lines.push("INCOMPLETE SCAN, totals are partial:", ...issues, "");
  }
  return lines;
}

function markdownRow(cells: readonly string[]): string {
  return `| ${cells.join(" | ")} |`;
}

function bullets(items: readonly string[]): string[] {
  return items.map((item) => `- ${markdownCell(item)}`);
}

function markdownTable({ headers, rows }: Section): string[] {
  return [
    markdownRow(headers),
    markdownRow(headers.map(() => "---")),
    ...rows.map((cells) => markdownRow(cells.map(markdownCell))),
  ];
}

function renderMarkdown(report: Report): string[] {
  const sections = findingSections(report);
  const outside = outsideTotalLines(report);
  const lines = ["# snoozedb-audit", "", scope(report), ""];
  if (sections.length > 0) {
    lines.push(`**Total: ${totalLine(report)}**`, "", ...bullets(totalLines(report)), "");
  } else if (report.complete) {
    lines.push("No waste found.", "");
  }
  if (outside.length > 0) lines.push("Not in the total:", "", ...bullets(outside), "");
  if (!report.complete) {
    lines.push("**INCOMPLETE SCAN, totals are partial:**", "", ...bullets(issueLines(report)), "");
  }
  for (const section of sections) {
    lines.push(`## ${section.title}`, "", ...markdownTable(section), "", ...section.notes, "");
  }
  return lines;
}

/** The CTA is left out of JSON and CSV, which other programs parse. */
export function render(report: Report, format: Format, options: { cta: boolean }): string {
  if (format === "json") return `${JSON.stringify(report, null, 2)}\n`;
  if (format === "csv") return renderCsv(report);
  const lines = format === "table" ? renderTable(report) : renderMarkdown(report);
  if (options.cta) lines.push(CTA, "");
  return lines.join("\n");
}
