import { CALENDAR, daysUntil, type MajorCalendar } from "./calendar.js";
import { extendedRates, rdsVcpu, type ExtendedRates, type PriceTable } from "./prices.js";
import { HOURS_PER_MONTH, isRunning, type DbInstance } from "./types.js";

const NOTICE_DAYS = 180;

export type ExtendedSupportStatus =
  | "charged"
  | "upcoming"
  | "not-running"
  | "opted-out"
  | "not-analyzed";

/** An amount is null when the class or the region is not in the price list. */
export interface ExtendedSupportFinding {
  id: string;
  region: string;
  engine: string;
  engineVersion: string;
  instanceClass: string;
  multiAz: boolean;
  vcpu: number | null;
  /** AWS status of the instance, such as "available" or "stopped". */
  dbStatus: string;
  status: ExtendedSupportStatus;
  /** Rate applied today, per vCPU-hour. */
  hourlyRateUsd: number | null;
  currentMonthlyUsd: number | null;
  /** What an instance that is not running would pay today if it were. */
  runningMonthlyUsd: number | null;
  next: { date: string; monthlyUsd: number | null } | null;
  /** Last day of standard support, for instances AWS will upgrade because they opted out. */
  supportEndsOn: string | null;
  /** Last day of Extended Support, when it is within the notice period. */
  extendedSupportEndsOn: string | null;
}

export interface FleetProjection {
  date: string;
  /** Total for the instances with a known price. */
  monthlyUsd: number;
  unknownCount: number;
}

type Phase = "standard" | "years1to2" | "year3" | "ended";

export function majorVersion(engine: string, engineVersion: string): string {
  return engineVersion
    .split(".")
    .slice(0, engine === "mysql" ? 2 : 1)
    .join(".");
}

function phaseOn(calendar: MajorCalendar, date: Date): Phase {
  if (daysUntil(calendar.billedFrom, date) > 0) return "standard";
  if (daysUntil(calendar.year3From, date) > 0) return "years1to2";
  return daysUntil(calendar.extendedEndsOn, date) >= 0 ? "year3" : "ended";
}

function rateFor(phase: Phase, rates: ExtendedRates | null): number | null {
  if (phase === "standard" || phase === "ended") return 0;
  return rates?.[phase] ?? null;
}

function nextIncrease(calendar: MajorCalendar, phase: Phase): string | null {
  if (phase === "standard") return calendar.billedFrom;
  return phase === "years1to2" ? calendar.year3From : null;
}

function compareVersions(left: string, right: string): number {
  return left.localeCompare(right, "en", { numeric: true });
}

/** True for a major released before the first one in the calendar. */
function isOlderThanCalendar(engine: string, major: string): boolean {
  const [oldest] = CALENDAR.get(engine)?.keys() ?? [];
  return oldest !== undefined && compareVersions(major, oldest) < 0;
}

/** Monthly charge for an instance running on `date`. The Multi-AZ standby is billed too. */
function monthlyCharge(
  db: DbInstance,
  calendar: MajorCalendar,
  prices: PriceTable,
  date: Date,
): number | null {
  const rate = rateFor(phaseOn(calendar, date), extendedRates(prices, db.region));
  if (rate === 0) return 0;
  const vcpu = rdsVcpu(prices, db.instanceClass);
  if (rate === null || vcpu === null) return null;
  return vcpu * (db.multiAz ? 2 : 1) * rate * HOURS_PER_MONTH;
}

function baseFinding(db: DbInstance, prices: PriceTable): ExtendedSupportFinding {
  return {
    id: db.id,
    region: db.region,
    engine: db.engine,
    engineVersion: db.engineVersion,
    instanceClass: db.instanceClass,
    multiAz: db.multiAz,
    vcpu: rdsVcpu(prices, db.instanceClass),
    dbStatus: db.status,
    status: "not-analyzed",
    hourlyRateUsd: null,
    currentMonthlyUsd: null,
    runningMonthlyUsd: null,
    next: null,
    supportEndsOn: null,
    extendedSupportEndsOn: null,
  };
}

function optedOutFinding(
  base: ExtendedSupportFinding,
  calendar: MajorCalendar,
): ExtendedSupportFinding {
  return {
    ...base,
    status: "opted-out",
    currentMonthlyUsd: 0,
    supportEndsOn: calendar.supportEndsOn,
  };
}

function chargeFinding(
  db: DbInstance,
  calendar: MajorCalendar,
  prices: PriceTable,
  now: Date,
): ExtendedSupportFinding {
  const phase = phaseOn(calendar, now);
  const running = isRunning(db);
  const charge = monthlyCharge(db, calendar, prices, now);
  const nextDate = nextIncrease(calendar, phase);
  const activeStatus = phase === "standard" ? "upcoming" : "charged";
  const endsSoon = daysUntil(calendar.extendedEndsOn, now) <= NOTICE_DAYS;
  return {
    ...baseFinding(db, prices),
    status: running ? activeStatus : "not-running",
    hourlyRateUsd: rateFor(phase, extendedRates(prices, db.region)),
    currentMonthlyUsd: running ? charge : 0,
    runningMonthlyUsd: running ? null : charge,
    next:
      nextDate === null
        ? null
        : {
            date: nextDate,
            monthlyUsd: monthlyCharge(db, calendar, prices, new Date(nextDate)),
          },
    extendedSupportEndsOn: endsSoon ? calendar.extendedEndsOn : null,
  };
}

function checkInstance(
  db: DbInstance,
  prices: PriceTable,
  now: Date,
): ExtendedSupportFinding | null {
  const majors = CALENDAR.get(db.engine);
  if (!majors || db.inCluster) return null;
  const major = majorVersion(db.engine, db.engineVersion);
  const calendar = majors.get(major);
  if (!calendar) return isOlderThanCalendar(db.engine, major) ? baseFinding(db, prices) : null;
  if (phaseOn(calendar, now) === "ended") return baseFinding(db, prices);
  if (daysUntil(calendar.billedFrom, now) > NOTICE_DAYS) return null;
  if (db.extendedSupportDisabled) return optedOutFinding(baseFinding(db, prices), calendar);
  return chargeFinding(db, calendar, prices, now);
}

export function checkExtendedSupport(
  instances: readonly DbInstance[],
  prices: PriceTable,
  now: Date,
): ExtendedSupportFinding[] {
  return instances
    .map((db) => checkInstance(db, prices, now))
    .filter((finding) => finding !== null);
}

function upcomingIncrease(db: DbInstance, now: Date): string | null {
  if (db.inCluster || db.extendedSupportDisabled) return null;
  const calendar = CALENDAR.get(db.engine)?.get(majorVersion(db.engine, db.engineVersion));
  return calendar ? nextIncrease(calendar, phaseOn(calendar, now)) : null;
}

/** The running fleet's monthly charge on the day of its earliest upcoming increase. */
export function projectFleet(
  instances: readonly DbInstance[],
  prices: PriceTable,
  now: Date,
): FleetProjection | null {
  const running = instances.filter(isRunning);
  const dates = running.map((db) => upcomingIncrease(db, now)).filter((day) => day !== null);
  const [date] = dates.toSorted();
  if (!date) return null;
  let monthlyUsd = 0;
  let unknownCount = 0;
  for (const finding of checkExtendedSupport(running, prices, new Date(date))) {
    if (finding.status !== "charged") continue;
    if (finding.currentMonthlyUsd === null) unknownCount += 1;
    else monthlyUsd += finding.currentMonthlyUsd;
  }
  return { date, monthlyUsd, unknownCount };
}
