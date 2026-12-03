import { describe, expect, test } from "bun:test";
import {
  artifactName,
  NPM_META_PACKAGE,
  NPM_PLATFORM_PACKAGES,
  NPM_REGISTRY_URL,
  npmDistTag,
  parseReleaseTag,
  parseTarget,
  TARGETS,
} from "./release";

describe("release identity", () => {
  test.each([
    ["v0.1.0", "0.1.0", false, "latest"],
    ["v1.2.3-rc.1", "1.2.3-rc.1", true, "next"],
    ["v1.2.3-beta.0", "1.2.3-beta.0", true, "next"],
    ["v0.0.0-rc.0", "0.0.0-rc.0", true, "next"],
  ] as const)(
    "derives version, prerelease status, and npm dist-tag from %s",
    (tag, version, prerelease, expectedDistTag) => {
      const parsed = parseReleaseTag(tag);
      expect(parsed).toEqual({ tag, version, prerelease });
      expect(npmDistTag(parsed.prerelease)).toBe(expectedDistTag);
    },
  );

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
    "v1.2.3+build.7",
    "v1.2.3-rc.2+build.7",
    "v1.2.3\n",
    "v1.2.3/../../other",
    "v0.0.0",
  ])("rejects invalid, build-metadata, or placeholder tag %j", (tag) => {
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

  test("defines npm package descriptors for all five release targets under @devmarkpro", () => {
    expect(NPM_REGISTRY_URL).toBe("https://registry.npmjs.org/");
    expect(NPM_META_PACKAGE).toBe("@devmarkpro/capacities-cli");
    expect(Object.keys(NPM_PLATFORM_PACKAGES).sort()).toEqual([...TARGETS].sort());
    for (const target of TARGETS) {
      const pkg = NPM_PLATFORM_PACKAGES[target];
      expect(pkg.target).toBe(target);
      expect(pkg.name).toBe(`@devmarkpro/capacities-cli-${target}`);
      expect(pkg.name.startsWith("@capacities")).toBe(false);
      expect(pkg.binaryFilename).toBe(target === "windows-x64" ? "capacities.exe" : "capacities");
      if (target.startsWith("linux-")) {
        expect(pkg.libc).toEqual(["glibc"]);
      } else {
        expect(pkg.libc).toBeUndefined();
      }
    }
  });
});
