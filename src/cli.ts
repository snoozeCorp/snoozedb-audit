import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { csvNotices } from "./csv.js";
import { loadPrices } from "./prices.js";
import { FORMATS, render, type Format } from "./render.js";
import { buildReport } from "./report.js";
import { AwsAccessError, type ScanOptions } from "./scan.js";
import { plain } from "./text.js";
import type { ScanResult } from "./types.js";

const EXIT = { ok: 0, awsError: 1, usage: 2 } as const;
const REGION_PATTERN = /^[a-z]{2,4}(?:-[a-z]+)+-\d{1,2}$/;

const HELP = `Usage: snoozedb-audit [options]

Finds AWS RDS waste with read-only calls, using your local AWS credentials.
Zero telemetry, runs 100% locally.

Options:
  --region <code>   Region to scan (default: your AWS environment or profile)
  --all-regions     Scan every region enabled for the account
  --profile <name>  AWS profile, including SSO profiles
  --extended        Also check Elastic IPs and EBS volumes
  --format <name>   table, json, markdown or csv (default: table)
  --no-cta          Hide the SnoozeDB line
  --version         Print the version
  --help            Print this help

Exit codes: 0 complete, 1 AWS error or incomplete scan, 2 usage error.
`;

export interface CliDependencies {
  scan: (options: ScanOptions) => Promise<ScanResult>;
  resolveRegion: (profile: string | null) => Promise<string | null>;
  now: () => Date;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

class UsageError extends Error {}

interface Options {
  region: string | null;
  allRegions: boolean;
  profile: string | null;
  extended: boolean;
  format: Format;
  cta: boolean;
  help: boolean;
  version: boolean;
}

function parseFlags(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      options: {
        region: { type: "string" },
        "all-regions": { type: "boolean", default: false },
        profile: { type: "string" },
        extended: { type: "boolean", default: false },
        format: { type: "string", default: "table" },
        "no-cta": { type: "boolean", default: false },
        help: { type: "boolean", default: false },
        version: { type: "boolean", default: false },
      },
    }).values;
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}

function checkRegion(region: string): string {
  if (REGION_PATTERN.test(region)) return region;
  throw new UsageError(`"${region}" is not an AWS region code, such as eu-west-3`);
}

function parseOptions(argv: string[]): Options {
  const flags = parseFlags(argv);
  const format = FORMATS.find((name) => name === flags.format);
  if (!format) throw new UsageError(`--format must be one of: ${FORMATS.join(", ")}`);
  if (flags.profile === "") throw new UsageError("--profile needs a name");
  if (flags.region !== undefined && flags["all-regions"]) {
    throw new UsageError("Use either --region or --all-regions");
  }
  return {
    region: flags.region === undefined ? null : checkRegion(flags.region),
    allRegions: flags["all-regions"],
    profile: flags.profile ?? null,
    extended: flags.extended,
    format,
    cta: !flags["no-cta"],
    help: flags.help,
    version: flags.version,
  };
}

function version(): string {
  const file = new URL("../package.json", import.meta.url);
  return (JSON.parse(readFileSync(file, "utf8")) as { version: string }).version;
}

async function chooseRegion(options: Options, deps: CliDependencies): Promise<string | null> {
  if (options.region) return options.region;
  const region = await deps.resolveRegion(options.profile);
  if (region) return checkRegion(region);
  if (options.allRegions) return null;
  throw new UsageError("No AWS region is configured. Use --region <code> or --all-regions");
}

async function audit(options: Options, deps: CliDependencies): Promise<number> {
  const { profile, extended, allRegions, format, cta } = options;
  const region = await chooseRegion(options, deps);
  deps.stderr(`Reading ${allRegions ? "all enabled regions" : region} (read-only)...\n`);
  const scan = await deps.scan({ region, allRegions, profile, extended });
  const report = buildReport({ scan, prices: loadPrices(), now: deps.now(), extended });
  if (format === "csv") deps.stderr(csvNotices(report));
  deps.stdout(render(report, format, { cta }));
  return report.complete ? EXIT.ok : EXIT.awsError;
}

/** Runs the command line and returns its exit code. */
export async function run(argv: string[], deps: CliDependencies): Promise<number> {
  try {
    const options = parseOptions(argv);
    if (options.help || options.version) {
      deps.stdout(options.help ? HELP : `${version()}\n`);
      return EXIT.ok;
    }
    return await audit(options, deps);
  } catch (error) {
    if (error instanceof UsageError) {
      deps.stderr(`${plain(error.message)}\nRun snoozedb-audit --help for the options.\n`);
      return EXIT.usage;
    }
    if (error instanceof AwsAccessError) {
      deps.stderr(`${error.message}\n`);
      return EXIT.awsError;
    }
    throw error;
  }
}
