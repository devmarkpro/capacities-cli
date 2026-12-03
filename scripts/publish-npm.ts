import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  NPM_META_PACKAGE,
  NPM_PLATFORM_PACKAGES,
  NPM_REGISTRY_URL,
  type NpmDistTag,
  npmDistTag,
  parseReleaseTag,
  TARGETS,
} from "./release";
import { resolveReleaseDirectory } from "./release-checksums";
import {
  assertValidTarballFilename,
  buildNpmCommandArgs,
  computeTarballHashes,
  type TarballEntry,
  type TarballManifest,
} from "./stage-npm";

export interface NpmCommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export type NpmCommandRunner = (args: string[], cwd: string) => Promise<NpmCommandResult>;

export type PublishedLookupResult =
  | { readonly kind: "not_found" }
  | { readonly kind: "exists"; readonly integrity: string };

export interface PublishOutcome {
  readonly name: string;
  readonly version: string;
  readonly distTag: NpmDistTag;
  readonly action: "published" | "skipped";
}

export interface PublishNpmOptions {
  readonly tag: string;
  readonly tarballDir: string;
  readonly expectedDistTag?: string;
  readonly npmCommand?: string;
  readonly runner?: NpmCommandRunner;
  readonly logger?: (line: string) => void;
}

export function createNpmRunner(npmCommand?: string): NpmCommandRunner {
  return async (args, cwd) => {
    const child = Bun.spawn(buildNpmCommandArgs(args, npmCommand), {
      cwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: 300_000,
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { stdout, stderr, exitCode };
  };
}

function isNpmNotFound(result: NpmCommandResult): boolean {
  const trimmed = result.stdout.trim();
  if (trimmed.length > 0) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: { code?: unknown } };
      if (parsed?.error?.code === "E404") return true;
    } catch {
      // Fall through to stderr inspection when stdout is not JSON.
    }
  }
  return (
    result.stderr.includes("npm error code E404") || result.stderr.includes("npm ERR! code E404")
  );
}

export async function lookupPublishedIntegrity(
  packageName: string,
  version: string,
  runner: NpmCommandRunner,
  cwd: string,
): Promise<PublishedLookupResult> {
  const result = await runner(
    [
      "view",
      `${packageName}@${version}`,
      "dist.integrity",
      "--json",
      "--registry",
      NPM_REGISTRY_URL,
    ],
    cwd,
  );
  if (result.exitCode === 0) {
    const trimmed = result.stdout.trim();
    if (trimmed.length === 0) {
      return { kind: "not_found" };
    }
    const parsed = JSON.parse(trimmed) as unknown;
    assert(
      typeof parsed === "string" && parsed.startsWith("sha512-"),
      `Unexpected dist.integrity value for ${packageName}@${version}: ${trimmed}`,
    );
    return { kind: "exists", integrity: parsed };
  }
  if (isNpmNotFound(result)) {
    return { kind: "not_found" };
  }
  throw new Error(
    `Failed to query ${packageName}@${version} on ${NPM_REGISTRY_URL} (exit ${result.exitCode}): ${result.stderr || result.stdout}`,
  );
}

export function parseDistTagsOutput(stdout: string): Map<string, string> {
  const tags = new Map<string, string>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    const separator = line.indexOf(":");
    assert(separator > 0, `Unexpected dist-tag line: ${line}`);
    const tag = line.slice(0, separator).trim();
    const version = line.slice(separator + 1).trim();
    assert(tag.length > 0 && version.length > 0, `Unexpected dist-tag line: ${line}`);
    tags.set(tag, version);
  }
  return tags;
}

export async function lookupDistTagVersion(
  packageName: string,
  distTag: NpmDistTag,
  runner: NpmCommandRunner,
  cwd: string,
): Promise<string | null> {
  const result = await runner(["dist-tag", "ls", packageName, "--registry", NPM_REGISTRY_URL], cwd);
  if (result.exitCode === 0) {
    const tags = parseDistTagsOutput(result.stdout);
    return tags.get(distTag) ?? null;
  }
  if (isNpmNotFound(result)) {
    return null;
  }
  throw new Error(
    `Failed to query dist-tags for ${packageName} on ${NPM_REGISTRY_URL} (exit ${result.exitCode}): ${result.stderr || result.stdout}`,
  );
}

export function validatePublishOrder(
  manifest: TarballManifest,
  expectedTag: string,
  expectedDistTagOverride?: string,
): readonly TarballEntry[] {
  const { tag, version, prerelease } = parseReleaseTag(expectedTag);
  const expectedDistTag = npmDistTag(prerelease);
  if (expectedDistTagOverride !== undefined) {
    assert.equal(
      expectedDistTagOverride,
      expectedDistTag,
      `NPM_DIST_TAG mismatch: expected ${expectedDistTag}, got ${expectedDistTagOverride}`,
    );
  }
  assert.equal(manifest.tag, tag, `Manifest tag mismatch: expected ${tag}, got ${manifest.tag}`);
  assert.equal(
    manifest.version,
    version,
    `Manifest version mismatch: expected ${version}, got ${manifest.version}`,
  );
  assert.equal(
    manifest.distTag,
    expectedDistTag,
    `Manifest dist-tag mismatch: expected ${expectedDistTag}, got ${manifest.distTag}`,
  );
  assert.equal(
    manifest.registry,
    NPM_REGISTRY_URL,
    `Refusing non-public registry: ${manifest.registry}`,
  );
  assert.equal(manifest.packages.length, TARGETS.length + 1, "Expected 5 platform packages + meta");

  const platformEntries = manifest.packages.slice(0, TARGETS.length);
  const metaEntry = manifest.packages[TARGETS.length];
  assert(metaEntry !== undefined, "Meta package entry is missing");
  assert.equal(metaEntry.target, "meta", "Meta package must be published last");
  assert.equal(metaEntry.name, NPM_META_PACKAGE, "Meta package must be published last");
  assertValidTarballFilename(metaEntry.filename);
  const seenTargets = new Set<string>();
  for (const entry of platformEntries) {
    assert(entry.target !== "meta", "Meta package must not precede platform packages");
    assert.equal(entry.name, NPM_PLATFORM_PACKAGES[entry.target].name);
    assert.equal(entry.version, version);
    assertValidTarballFilename(entry.filename);
    seenTargets.add(entry.target);
  }
  for (const target of TARGETS) {
    assert(seenTargets.has(target), `Missing platform package for ${target}`);
  }
  assert.equal(metaEntry.version, version);
  return manifest.packages;
}

export async function publishNpmPackages(options: PublishNpmOptions): Promise<PublishOutcome[]> {
  const tarballDir = resolve(options.tarballDir);
  const manifest = JSON.parse(
    await readFile(join(tarballDir, "tarballs.json"), "utf8"),
  ) as TarballManifest;
  const orderedPackages = validatePublishOrder(manifest, options.tag, options.expectedDistTag);

  // Verify every tarball on disk before publishing any package.
  const verifiedPaths = new Map<string, string>();
  for (const entry of orderedPackages) {
    const tarballPath = join(tarballDir, entry.filename);
    const hashes = await computeTarballHashes(tarballPath);
    assert.equal(
      hashes.integrity,
      entry.integrity,
      `Tarball integrity mismatch for ${entry.filename}`,
    );
    verifiedPaths.set(entry.name, tarballPath);
  }

  const runner = options.runner ?? createNpmRunner(options.npmCommand);
  const log = options.logger ?? ((line: string) => console.log(line));
  const outcomes: PublishOutcome[] = [];

  for (const entry of orderedPackages) {
    const lookup = await lookupPublishedIntegrity(entry.name, entry.version, runner, tarballDir);
    if (lookup.kind === "exists") {
      if (lookup.integrity !== entry.integrity) {
        throw new Error(
          `Refusing to overwrite ${entry.name}@${entry.version}: published integrity ${lookup.integrity} differs from staged ${entry.integrity}`,
        );
      }
      log(`Skipping ${entry.name}@${entry.version} (already published with matching integrity).`);
      outcomes.push({
        name: entry.name,
        version: entry.version,
        distTag: manifest.distTag,
        action: "skipped",
      });
      continue;
    }

    const currentTagVersion = await lookupDistTagVersion(
      entry.name,
      manifest.distTag,
      runner,
      tarballDir,
    );
    const shouldGuardDowngrade =
      currentTagVersion !== null &&
      (manifest.distTag === "next" || !currentTagVersion.includes("-"));
    if (shouldGuardDowngrade && Bun.semver.order(entry.version, currentTagVersion) < 0) {
      throw new Error(
        `Refusing to move ${manifest.distTag} dist-tag backward for ${entry.name}: published ${manifest.distTag} ${currentTagVersion} is newer than ${entry.version}`,
      );
    }

    const tarballPath = verifiedPaths.get(entry.name);
    assert(tarballPath, `Missing verified tarball path for ${entry.name}`);
    const publishResult = await runner(
      [
        "publish",
        tarballPath,
        "--access",
        "public",
        "--provenance",
        "--tag",
        manifest.distTag,
        "--registry",
        NPM_REGISTRY_URL,
      ],
      tarballDir,
    );
    if (publishResult.exitCode !== 0) {
      throw new Error(
        `npm publish failed for ${entry.name}@${entry.version} (exit ${publishResult.exitCode}): ${publishResult.stderr || publishResult.stdout}`,
      );
    }
    log(`Published ${entry.name}@${entry.version} (tag: ${manifest.distTag}).`);
    outcomes.push({
      name: entry.name,
      version: entry.version,
      distTag: manifest.distTag,
      action: "published",
    });
  }

  return outcomes;
}

if (import.meta.main) {
  const tag = process.argv[2] ?? "";
  const tarballDir = resolveReleaseDirectory(process.argv[3] ?? "dist/npm-tarballs");
  const expectedDistTag = process.env.NPM_DIST_TAG;
  await publishNpmPackages({
    tag,
    tarballDir,
    ...(expectedDistTag !== undefined ? { expectedDistTag } : {}),
  });
}
