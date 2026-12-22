#!/usr/bin/env node
import { run } from "./cli.js";
import { resolveRegion, scan } from "./scan.js";

// A closed pipe, as in `snoozedb-audit | head`, is not an error.
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EPIPE") throw error;
});

process.exitCode = await run(process.argv.slice(2), {
  scan,
  resolveRegion,
  now: () => new Date(),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
});
