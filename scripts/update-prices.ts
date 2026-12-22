/**
 * Rebuilds data/prices.json from the public AWS price list. No AWS credentials are needed.
 *
 * Usage: npm run update-prices
 */
import { writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

const HOST = "https://pricing.us-east-1.amazonaws.com";
const PARALLEL_REGIONS = 4;

/** Price order in a class entry: Single-AZ then Multi-AZ, for each engine. */
const ENGINES = ["MySQL", "PostgreSQL", "MariaDB"];
const DEPLOYMENTS = ["Single-AZ", "Multi-AZ"];
const EXTENDED_USAGE = /(?:^|-)ExtendedSupport:(Yr1-Yr2|Yr3):(?:MySQL|PostgreSQL)[\d.]+$/;
const BACKUP_USAGE = /(?:^|-)RDS:ChargedBackupUsage$/;

type Row = Record<string, string>;

interface RegionPrices {
  extendedSupport: [number, number] | null;
  backupGbMonth: number | null;
  classes: Record<string, (number | null)[]>;
}

export function parseCsvLine(line: string): string[] {
  const fields = line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g);
  return [...fields].map((match) => (match[1] ?? match[2] ?? "").replaceAll('""', '"'));
}

/** Collects one region's rows and refuses two different prices for the same item. */
export class RegionPriceBuilder {
  private readonly found = new Map<string, number>();
  private readonly classes = new Map<string, number>();
  private readonly region: string;

  constructor(region: string) {
    this.region = region;
  }

  add(row: Row): void {
    if (row["TermType"] !== "OnDemand") return;
    const engine = row["Database Engine"] ?? "";
    const usage = row["usageType"] ?? "";
    const extended = EXTENDED_USAGE.exec(usage);
    if (extended?.[1] && row["Unit"] === "vCPU-hour" && ENGINES.includes(engine)) {
      this.set(`extended:${extended[1]}`, row);
    } else if (BACKUP_USAGE.test(usage) && engine === "Any") {
      this.set("backup", row);
    } else if (row["Unit"] === "Hrs") {
      this.addCompute(row, engine);
    }
  }

  private addCompute(row: Row, engine: string): void {
    const instanceClass = row["Instance Type"] ?? "";
    const deployment = row["Deployment Option"] ?? "";
    if (!instanceClass.startsWith("db.") || !ENGINES.includes(engine)) return;
    if (!DEPLOYMENTS.includes(deployment)) return;
    const vcpu = Number(row["vCPU"]);
    if (!Number.isInteger(vcpu) || vcpu <= 0) {
      throw new Error(`${this.region}: no vCPU count for ${instanceClass}`);
    }
    this.classes.set(instanceClass, vcpu);
    this.set(`${instanceClass}:${engine}:${deployment}`, row);
  }

  private set(key: string, row: Row): void {
    const price = Number(row["PricePerUnit"]);
    if (!Number.isFinite(price) || price <= 0) return;
    const known = this.found.get(key);
    if (known !== undefined && known !== price) {
      throw new Error(`${this.region}: conflicting prices for ${key}: ${known} and ${price}`);
    }
    this.found.set(key, price);
  }

  finish(): { prices: RegionPrices; vcpu: Record<string, number> } {
    const years1to2 = this.found.get("extended:Yr1-Yr2");
    const year3 = this.found.get("extended:Yr3");
    const classes: RegionPrices["classes"] = {};
    for (const instanceClass of [...this.classes.keys()].toSorted()) {
      classes[instanceClass] = ENGINES.flatMap((engine) =>
        DEPLOYMENTS.map((option) => this.found.get(`${instanceClass}:${engine}:${option}`) ?? null),
      );
    }
    return {
      prices: {
        extendedSupport: years1to2 && year3 ? [years1to2, year3] : null,
        backupGbMonth: this.found.get("backup") ?? null,
        classes,
      },
      vcpu: Object.fromEntries(this.classes),
    };
  }
}

async function get(path: string): Promise<Response> {
  const response = await fetch(`${HOST}${path}`);
  if (!response.ok) throw new Error(`GET ${path} failed: HTTP ${response.status}`);
  return response;
}

async function readRegion(region: string, jsonPath: string) {
  const response = await get(jsonPath.replace(/index\.json$/, "index.csv"));
  if (!response.body) throw new Error(`${region}: empty price list`);
  const lines = createInterface({ input: Readable.fromWeb(response.body), crlfDelay: Infinity });
  const builder = new RegionPriceBuilder(region);
  let header: string[] | null = null;
  for await (const line of lines) {
    if (header) {
      const values = parseCsvLine(line);
      builder.add(Object.fromEntries(header.map((name, index) => [name, values[index] ?? ""])));
    } else if (line.startsWith('"SKU"')) {
      header = parseCsvLine(line);
    }
  }
  if (!header) throw new Error(`${region}: no header row in the price list`);
  return builder.finish();
}

function sorted<T>(map: Map<string, T>): Record<string, T> {
  return Object.fromEntries([...map].toSorted(([a], [b]) => a.localeCompare(b)));
}

async function main(): Promise<void> {
  const index = (await (
    await get("/offers/v1.0/aws/AmazonRDS/current/region_index.json")
  ).json()) as {
    publicationDate: string;
    regions: Record<string, { currentVersionUrl: string }>;
  };
  const queue = Object.entries(index.regions).toSorted(([a], [b]) => a.localeCompare(b));
  const regions = new Map<string, RegionPrices>();
  const vcpu = new Map<string, number>();
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [region, { currentVersionUrl }] = next;
      const result = await readRegion(region, currentVersionUrl);
      regions.set(region, result.prices);
      for (const [name, count] of Object.entries(result.vcpu)) {
        if ((vcpu.get(name) ?? count) !== count) throw new Error(`Conflicting vCPUs for ${name}`);
        vcpu.set(name, count);
      }
      process.stderr.write(`${region}: ${Object.keys(result.prices.classes).length} classes\n`);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_REGIONS }, worker));
  const table = {
    publishedAt: index.publicationDate,
    vcpu: sorted(vcpu),
    regions: sorted(regions),
  };
  const target = new URL("../data/prices.json", import.meta.url);
  await writeFile(target, `${JSON.stringify(table)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
