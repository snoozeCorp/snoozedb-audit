import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SOURCE = new URL("./", import.meta.url);
const ALLOWED = [
  "DescribeAddressesCommand",
  "DescribeRegionsCommand",
  "EC2Client",
  "RDSClient",
  "paginateDescribeDBInstances",
  "paginateDescribeDBSnapshots",
  "paginateDescribeVolumes",
];

const files = readdirSync(SOURCE).filter((name) => name.endsWith(".ts") && !name.includes(".test"));
const read = (name: string) => readFileSync(new URL(name, SOURCE), "utf8");

describe("read-only guarantee", () => {
  it("uses the AWS SDK in scan.ts only", () => {
    expect(files.filter((name) => read(name).includes("@aws-sdk/"))).toEqual(["scan.ts"]);
  });

  it("imports nothing that can write to AWS", () => {
    const imports = [...read("scan.ts").matchAll(/import \{([^}]*)\} from "@aws-sdk\/[^"]+"/g)];
    const names = imports.flatMap((match) => (match[1] ?? "").split(","));
    const values = names.map((name) => name.trim()).filter((name) => !/^(type .*)?$/.test(name));
    expect(values.toSorted()).toEqual(ALLOWED.toSorted());
    expect(read("scan.ts").match(/@aws-sdk\//g)).toHaveLength(imports.length);
  });

  it("has no other network access", () => {
    const network = /\bfetch\(|node:(?:https?|net|tls|dgram|dns|child_process)|\bimport\(/;
    const names = files.filter((name) => name !== "fake-aws.ts" && network.test(read(name)));
    expect(names).toEqual([]);
  });
});
