import { describe, expect, test } from "bun:test";
import { findForeignHosts } from "./check-lockfile-registry";

describe("findForeignHosts", () => {
  test("accepts a lockfile with default-registry entries only", () => {
    const lockfile = `"packages": { "zod": ["zod@4.6.7", "", {}, "sha512-abc"] }`;

    expect(findForeignHosts(lockfile)).toEqual([]);
  });

  test("accepts explicit public npm registry URLs", () => {
    const lockfile = `"zod": ["zod@4.6.7", "https://registry.npmjs.org/zod/-/zod-4.6.7.tgz"]`;

    expect(findForeignHosts(lockfile)).toEqual([]);
  });

  test("reports a private mirror host once, however often it appears", () => {
    const mirror = "https://mirror.example.com/api/npm/npm";
    const lockfile = `
      "zod": ["zod@4.6.7", "${mirror}/zod/-/zod-4.6.7.tgz"],
      "commander": ["commander@15.1.0", "${mirror}/commander/-/commander-15.1.0.tgz"]
    `;

    expect(findForeignHosts(lockfile)).toEqual(["mirror.example.com"]);
  });

  test("reports git and tarball hosts as well", () => {
    const lockfile = `"x": ["x@github:owner/x", "https://codeload.github.com/owner/x/tar.gz/abc"]`;

    expect(findForeignHosts(lockfile)).toEqual(["codeload.github.com"]);
  });
});
