import { computeHourly, type PriceTable } from "./prices.js";
import { HOURS_PER_MONTH, isRunning, type DbInstance } from "./types.js";

const HOURS_PER_WEEK = 168;
/** Monday to Friday, 08:00-19:00. */
const WORKING_HOURS_PER_WEEK = 55;
export const SAVED_SHARE = 1 - WORKING_HOURS_PER_WEEK / HOURS_PER_WEEK;

const ENVIRONMENT_TAGS = new Set(["name", "env", "environment", "stage"]);
const PROD_WORDS = new Set(["prod", "production", "prd", "live"]);
const NON_PROD_WORDS = new Set([
  "dev",
  "development",
  "staging",
  "stage",
  "test",
  "qa",
  "preview",
  "sandbox",
  "nonprod",
  "preprod",
]);

export type Environment = "prod" | "non-prod" | "unknown";

/** "candidate" looks non-prod; "review" is Single-AZ with no hint either way. */
export interface SchedulingFinding {
  id: string;
  region: string;
  engine: string;
  instanceClass: string;
  multiAz: boolean;
  status: "candidate" | "review";
  /** Null for a review, or when the class, engine or region has no known price. */
  monthlySavingUsd: number | null;
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replaceAll(/(?<![a-z0-9])(non|pre)[-_. ]?prod(?:uction)?(?![a-z])/g, "$1prod")
    .split(/[^a-z0-9]+/)
    .map((word) => word.replace(/\d+$/, ""));
}

export function classifyEnvironment(id: string, tags: Record<string, string>): Environment {
  const found = words(id);
  for (const [key, value] of Object.entries(tags)) {
    if (ENVIRONMENT_TAGS.has(key.toLowerCase())) found.push(...words(value));
  }
  if (found.some((word) => PROD_WORDS.has(word))) return "prod";
  return found.some((word) => NON_PROD_WORDS.has(word)) ? "non-prod" : "unknown";
}

/** RDS refuses to stop replicated instances and SQL Server Multi-AZ. */
function canBeStopped(db: DbInstance): boolean {
  if (!isRunning(db) || db.inCluster || db.hasReplication) return false;
  return !(db.multiAz && db.engine.startsWith("sqlserver"));
}

function checkInstance(db: DbInstance, prices: PriceTable): SchedulingFinding | null {
  const environment = classifyEnvironment(db.id, db.tags);
  if (environment === "prod" || !canBeStopped(db)) return null;
  if (environment === "unknown" && db.multiAz) return null;
  const { id, region, engine, instanceClass, multiAz } = db;
  const base = { id, region, engine, instanceClass, multiAz };
  if (environment === "unknown") return { ...base, status: "review", monthlySavingUsd: null };
  const hourly = computeHourly(prices, db);
  const monthlySavingUsd = hourly === null ? null : hourly * HOURS_PER_MONTH * SAVED_SHARE;
  return { ...base, status: "candidate", monthlySavingUsd };
}

export function checkScheduling(
  instances: readonly DbInstance[],
  prices: PriceTable,
): SchedulingFinding[] {
  return instances.map((db) => checkInstance(db, prices)).filter((finding) => finding !== null);
}
