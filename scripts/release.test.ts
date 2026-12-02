import { describe, expect, test } from "bun:test";
import { artifactName, parseReleaseTag, parseTarget } from "./release";

describe("release identity", () => {
  test.each([
    ["v0.1.0", "0.1.0", false],
    ["v1.2.3-rc.1", "1.2.3-rc.1", true],
    ["v1.2.3+build.7", "1.2.3+build.7", false],
    ["v1.2.3-rc.2+build.7", "1.2.3-rc.2+build.7", true],
  ] as const)("derives version and prerelease status from %s", (tag, version, prerelease) => {
    expect(parseReleaseTag(tag)).toEqual({ tag, version, prerelease });
  });

  test.each([
    "",
    "1.2.3",
    "v1.2",
    "v01.2.3",
    "v1.02.3",
    "v1.2.03",
    "v1.2.3-rc.01",
    "v1.2.3-",
    "v1.2.3+",
    "v1.2.3\n",
    "v1.2.3/../../other",
    "v0.0.0",
  ])("rejects invalid or placeholder tag %j", (tag) => {
    expect(() => parseReleaseTag(tag)).toThrow();
  });

  test("names downloads with tag and platform and only Windows gets .exe", () => {
    expect(artifactName("v0.1.0-rc.1", parseTarget("darwin-arm64"))).toBe(
      "capacities-v0.1.0-rc.1-darwin-arm64",
    );
    expect(artifactName("v1.2.3", parseTarget("windows-x64"))).toBe(
      "capacities-v1.2.3-windows-x64.exe",
    );
    expect(() => parseTarget("linux-ia32")).toThrow();
    expect(() => artifactName("../bad", parseTarget("linux-x64"))).toThrow();
  });
});
