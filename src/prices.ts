import { readFileSync } from "node:fs";

/** Built by scripts/update-prices.ts from the public AWS price list. USD. */
export interface PriceTable {
  publishedAt: string;
  vcpu: Record<string, number>;
  regions: Record<string, RegionPrices>;
}

interface RegionPrices {
  /** Per vCPU-hour: years 1-2, then year 3. */
  extendedSupport: [number, number] | null;
  backupGbMonth: number | null;
  /** Hourly prices per class: Single-AZ then Multi-AZ, for each engine in ENGINE_ORDER. */
  classes: Record<string, (number | null)[]>;
}

export interface ExtendedRates {
  years1to2: number;
  year3: number;
}

const ENGINE_ORDER = ["mysql", "postgres", "mariadb"];

export function loadPrices(): PriceTable {
  const file = new URL("../data/prices.json", import.meta.url);
  return JSON.parse(readFileSync(file, "utf8")) as PriceTable;
}

function lookup<T>(record: Record<string, T>, key: string): T | null {
  return Object.hasOwn(record, key) ? (record[key] ?? null) : null;
}

export function rdsVcpu(prices: PriceTable, instanceClass: string): number | null {
  return lookup(prices.vcpu, instanceClass);
}

/** On-demand hourly compute price, or null when the list has no match. */
export function computeHourly(
  prices: PriceTable,
  input: { region: string; engine: string; instanceClass: string; multiAz: boolean },
): number | null {
  const engineIndex = ENGINE_ORDER.indexOf(input.engine);
  const region = lookup(prices.regions, input.region);
  if (engineIndex === -1 || region === null) return null;
  const row = lookup(region.classes, input.instanceClass);
  return row?.[engineIndex * 2 + (input.multiAz ? 1 : 0)] ?? null;
}

export function extendedRates(prices: PriceTable, region: string): ExtendedRates | null {
  const pair = lookup(prices.regions, region)?.extendedSupport;
  return pair ? { years1to2: pair[0], year3: pair[1] } : null;
}

export function backupGbMonth(prices: PriceTable, region: string): number | null {
  return lookup(prices.regions, region)?.backupGbMonth ?? null;
}
