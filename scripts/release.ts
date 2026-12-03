import { z } from "zod";

// SemVer 2.0 without build metadata (+...): numeric prerelease identifiers cannot have leading zeroes.
// Build metadata is rejected because npm strips +build on publish, which would cause tag/version collisions.
const number = "(?:0|[1-9][0-9]*)";
const prereleaseId = `(?:${number}|[0-9]*[A-Za-z-][0-9A-Za-z-]*)`;
const tagSchema = z
  .string()
  .regex(
    new RegExp(`^v${number}\\.${number}\\.${number}(?:-${prereleaseId}(?:\\.${prereleaseId})*)?$`),
  )
  .refine(
    (tag) => tag === tag.trim() && tag !== "v0.0.0",
    "Expected a non-placeholder v-prefixed SemVer tag without build metadata",
  );

export const TARGETS = [
  "darwin-arm64",
  "darwin-x64",
  "linux-x64",
  "linux-arm64",
  "windows-x64",
] as const;

const targetSchema = z.enum(TARGETS);
export type ReleaseTarget = z.infer<typeof targetSchema>;

export const BUN_TARGETS: Record<ReleaseTarget, string> = {
  "darwin-arm64": "bun-darwin-arm64",
  "darwin-x64": "bun-darwin-x64",
  "linux-x64": "bun-linux-x64-baseline",
  "linux-arm64": "bun-linux-arm64",
  "windows-x64": "bun-windows-x64-baseline",
};

export const NPM_REGISTRY_URL = "https://registry.npmjs.org/";
export const NPM_META_PACKAGE = "@devmarkpro/capacities-cli";

export interface NpmPlatformPackage {
  readonly target: ReleaseTarget;
  readonly name: string;
  readonly os: readonly [string];
  readonly cpu: readonly [string];
  readonly libc?: readonly [string];
  readonly binaryFilename: string;
}

export const NPM_PLATFORM_PACKAGES: Record<ReleaseTarget, NpmPlatformPackage> = {
  "darwin-arm64": {
    target: "darwin-arm64",
    name: "@devmarkpro/capacities-cli-darwin-arm64",
    os: ["darwin"],
    cpu: ["arm64"],
    binaryFilename: "capacities",
  },
  "darwin-x64": {
    target: "darwin-x64",
    name: "@devmarkpro/capacities-cli-darwin-x64",
    os: ["darwin"],
    cpu: ["x64"],
    binaryFilename: "capacities",
  },
  "linux-x64": {
    target: "linux-x64",
    name: "@devmarkpro/capacities-cli-linux-x64",
    os: ["linux"],
    cpu: ["x64"],
    libc: ["glibc"],
    binaryFilename: "capacities",
  },
  "linux-arm64": {
    target: "linux-arm64",
    name: "@devmarkpro/capacities-cli-linux-arm64",
    os: ["linux"],
    cpu: ["arm64"],
    libc: ["glibc"],
    binaryFilename: "capacities",
  },
  "windows-x64": {
    target: "windows-x64",
    name: "@devmarkpro/capacities-cli-windows-x64",
    os: ["win32"],
    cpu: ["x64"],
    binaryFilename: "capacities.exe",
  },
};

export type NpmDistTag = "next" | "latest";

export function parseReleaseTag(input: unknown) {
  const tag = tagSchema.parse(input);
  const version = tag.slice(1);
  return { tag, version, prerelease: version.includes("-") };
}

export function npmDistTag(prerelease: boolean): NpmDistTag {
  return prerelease ? "next" : "latest";
}

export function parseTarget(input: unknown): ReleaseTarget {
  return targetSchema.parse(input);
}

export function artifactName(tag: string, target: ReleaseTarget): string {
  parseReleaseTag(tag);
  return `capacities-${tag}-${target}${target === "windows-x64" ? ".exe" : ""}`;
}
