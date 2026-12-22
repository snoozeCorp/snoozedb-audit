/**
 * RDS Extended Support calendar, read on 2026-12-22 from:
 * https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/MySQL.Concepts.VersionMgmt.html
 * https://docs.aws.amazon.com/AmazonRDS/latest/PostgreSQLReleaseNotes/postgresql-release-calendar.html
 */
export interface MajorCalendar {
  /** Last day of standard support. */
  supportEndsOn: string;
  /** First day billed at the years 1-2 rate. */
  billedFrom: string;
  /** First day billed at the year 3 rate. */
  year3From: string;
  /** Last day of Extended Support. */
  extendedEndsOn: string;
}

function major(
  supportEndsOn: string,
  billedFrom: string,
  year3From: string,
  extendedEndsOn: string,
): MajorCalendar {
  return { supportEndsOn, billedFrom, year3From, extendedEndsOn };
}

/** Majors in ascending order, by RDS engine name. */
export const CALENDAR: ReadonlyMap<string, ReadonlyMap<string, MajorCalendar>> = new Map([
  [
    "mysql",
    new Map([
      ["5.7", major("2024-02-29", "2024-03-01", "2026-03-01", "2029-06-30")],
      ["8.0", major("2026-07-31", "2026-08-01", "2028-08-01", "2029-07-31")],
      ["8.4", major("2029-07-31", "2029-08-01", "2031-08-01", "2032-07-31")],
    ]),
  ],
  [
    "postgres",
    new Map([
      ["11", major("2024-02-29", "2024-04-01", "2026-04-01", "2027-03-31")],
      ["12", major("2025-02-28", "2025-03-01", "2027-03-01", "2028-02-29")],
      ["13", major("2026-02-28", "2026-03-01", "2028-03-01", "2029-02-28")],
      ["14", major("2027-02-28", "2027-03-01", "2029-03-01", "2030-02-28")],
      ["15", major("2028-02-29", "2028-03-01", "2030-03-01", "2031-02-28")],
    ]),
  ],
]);

const DAY_MS = 86_400_000;

/** Whole days from the UTC day of `now` to an ISO date; negative when the date is past. */
export function daysUntil(isoDate: string, now: Date): number {
  const today = Math.floor(now.getTime() / DAY_MS);
  return Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS - today;
}
