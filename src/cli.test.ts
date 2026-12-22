import { describe, expect, it, vi } from "vitest";
import { run } from "./cli.js";
import { db, NOW, scanResult } from "./fixtures.js";
import { AwsAccessError, type ScanOptions } from "./scan.js";
import type { ScanResult } from "./types.js";

async function invoke(
  argv: string[],
  options: { result?: Partial<ScanResult>; error?: Error; region?: string | null } = {},
) {
  const { region = "eu-west-3" } = options;
  const scan = vi.fn<(scanOptions: ScanOptions) => Promise<ScanResult>>(async () => {
    if (options.error) throw options.error;
    return scanResult(options.result);
  });
  let stdout = "";
  let stderr = "";
  const code = await run(argv, {
    scan,
    resolveRegion: async () => region,
    now: () => NOW,
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
  });
  return { code, stdout, stderr, scan };
}

describe("run", () => {
  it("scans the default region and exits 0, even with findings", async () => {
    const result = await invoke([], { result: { instances: [db({ engineVersion: "12.22" })] } });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("$584.00");
    expect(result.stdout).toContain("https://snoozedb.com");
    expect(result.scan).toHaveBeenCalledWith({
      region: "eu-west-3",
      allRegions: false,
      profile: null,
      extended: false,
    });
  });

  it("passes every flag on", async () => {
    const { scan, stdout } = await invoke([
      "--all-regions",
      "--profile=dev",
      "--extended",
      "--format",
      "json",
    ]);
    expect(scan).toHaveBeenCalledWith({
      region: "eu-west-3",
      allRegions: true,
      profile: "dev",
      extended: true,
    });
    expect(JSON.parse(stdout)).toMatchObject({ schemaVersion: 1, addresses: [] });
  });

  it("hides the CTA", async () => {
    expect((await invoke(["--no-cta"])).stdout).not.toContain("snoozedb.com");
  });

  it("can scan all regions without a default region", async () => {
    expect((await invoke(["--all-regions"], { region: null })).code).toBe(0);
  });

  it.each([
    [["--nope"]],
    [["extra"]],
    [["--format", "xml"]],
    [["--region", "paris"]],
    [["--region", "evil.example.com/"]],
    [["--region", "us-east-1", "--all-regions"]],
    [["--region"]],
    [["--profile", ""]],
  ])("exits 2 without calling AWS for %j", async (argv) => {
    const { code, stdout, stderr, scan } = await invoke(argv);
    expect({ code, stdout }).toEqual({ code: 2, stdout: "" });
    expect(stderr).toContain("--help");
    expect(scan).not.toHaveBeenCalled();
  });

  it("asks for a region when none is configured", async () => {
    const { code, stderr } = await invoke([], { region: null });
    expect(code).toBe(2);
    expect(stderr).toContain("--region");
  });

  it("exits 1 on refused access, without a stack trace", async () => {
    const { code, stdout, stderr } = await invoke([], { error: new AwsAccessError("expired") });
    expect({ code, stdout }).toEqual({ code: 1, stdout: "" });
    expect(stderr).toContain("expired");
    expect(stderr).not.toMatch(/\n\s+at /);
  });

  it("prints partial results and exits 1", async () => {
    const issue = { region: "eu-west-3", action: "rds:DescribeDBSnapshots", message: "denied" };
    const { code, stdout } = await invoke([], { result: { issues: [issue] } });
    expect(code).toBe(1);
    expect(stdout).toContain("INCOMPLETE SCAN");
  });

  it("reports what CSV cannot hold on stderr", async () => {
    const issue = { region: "eu-west-3", action: "rds:DescribeDBSnapshots", message: "denied" };
    const { code, stderr } = await invoke(["--format", "csv"], {
      result: { issues: [issue], instances: [db({ inCluster: true })] },
    });
    expect(code).toBe(1);
    expect(stderr).toContain("rds:DescribeDBSnapshots");
    expect(stderr).toContain("1 Aurora or Multi-AZ DB cluster instance not analyzed");
    expect(stderr).toContain("AWS prices of 2026-12-18");
  });

  it("prints help and version", async () => {
    const help = await invoke(["--help"]);
    expect(help.code).toBe(0);
    for (const flag of ["--region", "--all-regions", "--profile", "--extended", "--no-cta"]) {
      expect(help.stdout).toContain(flag);
    }
    expect((await invoke(["--version"])).stdout).toMatch(/^\d+\.\d+\.\d+\n$/);
  });
});
