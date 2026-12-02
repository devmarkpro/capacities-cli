import { z } from "zod";

// SemVer 2.0: numeric prerelease identifiers cannot have leading zeroes.
const number = "(?:0|[1-9][0-9]*)";
const prereleaseId = `(?:${number}|[0-9]*[A-Za-z-][0-9A-Za-z-]*)`;
const tagSchema = z
  .string()
  .regex(
    new RegExp(
      `^v${number}\\.${number}\\.${number}(?:-${prereleaseId}(?:\\.${prereleaseId})*)?(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$`,
    ),
  )
  .refine(
    (tag) => tag === tag.trim() && tag !== "v0.0.0",
    "Expected a non-placeholder v-prefixed SemVer tag",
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

export function parseReleaseTag(input: unknown) {
  const tag = tagSchema.parse(input);
  const version = tag.slice(1);
  return { tag, version, prerelease: version.split("+")[0]?.includes("-") ?? false };
}

export function parseTarget(input: unknown): ReleaseTarget {
  return targetSchema.parse(input);
}

export function artifactName(tag: string, target: ReleaseTarget): string {
  parseReleaseTag(tag);
  return `capacities-${tag}-${target}${target === "windows-x64" ? ".exe" : ""}`;
}
