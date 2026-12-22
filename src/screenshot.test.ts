import { expect, it } from "vitest";
import { db, NOW, scanResult } from "./fixtures.js";
import { loadPrices } from "./prices.js";
import { render } from "./render.js";
import { buildReport } from "./report.js";

const LINE_HEIGHT = 18;
const CHARACTER_WIDTH = 8.2;
const PADDING = 20;

const SAMPLE = scanResult({
  instances: [
    db({ id: "orders", engineVersion: "12.22" }),
    db({ id: "billing", engineVersion: "14.15", instanceClass: "db.m6g.large" }),
    db({ id: "api-staging", multiAz: false }),
    db({ id: "etl-dev", multiAz: false, instanceClass: "db.m6g.large" }),
  ],
  snapshots: [
    {
      id: "crm-final",
      region: "us-east-1",
      sourceInstanceId: "crm",
      sourceResourceId: "db-GONE",
      copiedFromRegion: null,
      allocatedGb: 500,
    },
  ],
});

/** Non-breaking spaces keep the columns aligned where renderers collapse plain ones. */
function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll(" ", "&#160;");
}

function lineColor(line: string): string {
  if (line.startsWith("TOTAL")) return "#7ee787";
  return /^[A-Z]{4,} {2}/.test(line) ? "#8b949e" : "#e6edf3";
}

function terminalSvg(lines: readonly string[]): string {
  const columns = Math.max(...lines.map((line) => line.length));
  const width = Math.ceil(columns * CHARACTER_WIDTH) + PADDING * 2;
  const height = lines.length * LINE_HEIGHT + PADDING * 2;
  const text = lines.map((line, index) => {
    const y = PADDING + (index + 1) * LINE_HEIGHT - 5;
    return `<text x="${PADDING}" y="${y}" fill="${lineColor(line)}">${escapeXml(line)}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Sample snoozedb-audit report in a terminal">
<rect width="100%" height="100%" rx="8" fill="#0d1117"/>
<g font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="13">
${text.join("\n")}
</g>
</svg>
`;
}

it("matches the README screenshot (update it with: npx vitest run -u)", async () => {
  const report = buildReport({ scan: SAMPLE, prices: loadPrices(), now: NOW, extended: false });
  const output = render(report, "table", { cta: true }).trimEnd().split("\n");
  const svg = terminalSvg(["$ npx snoozedb-audit", "", ...output]);
  await expect(svg).toMatchFileSnapshot("../docs/screenshot.svg");
});
