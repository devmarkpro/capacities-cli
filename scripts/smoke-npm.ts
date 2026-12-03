import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  NPM_META_PACKAGE,
  NPM_PLATFORM_PACKAGES,
  parseReleaseTag,
  parseTarget,
  type ReleaseTarget,
} from "./release";
import { resolveReleaseDirectory } from "./release-checksums";
import {
  assertValidTarballFilename,
  buildNpmCommandArgs,
  computeTarballHashes,
  type TarballManifest,
} from "./stage-npm";

export interface SmokeNpmOptions {
  readonly tag: string;
  readonly tarballDir: string;
  readonly npmCommand?: string;
  readonly registryUrl?: string;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
}

const UNREACHABLE_REGISTRY_URL = "http://127.0.0.1:9/";

export function detectHostTarget(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): ReleaseTarget {
  const normalizedPlatform = platform === "win32" ? "windows" : platform;
  return parseTarget(`${normalizedPlatform}-${arch}`);
}

export function installedBinPath(
  installDir: string,
  platform: NodeJS.Platform = process.platform,
): string {
  return join(
    installDir,
    "node_modules",
    ".bin",
    platform === "win32" ? "capacities.cmd" : "capacities",
  );
}

export function buildIsolatedSmokeEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const env: Record<string, string> = {
    CAPACITIES_NO_KEYCHAIN: "1",
    CAPACITIES_API_URL: "http://127.0.0.1:9",
    RELEASE_VERSION: "99.99.99",
    npm_package_version: "99.99.99",
    npm_config_update_notifier: "false",
    CAPACITIES_CLI_VERSION: "99.99.99",
  };
  for (const key of [
    "PATH",
    "PATHEXT",
    "COMSPEC",
    "SYSTEMROOT",
    "WINDIR",
    "TEMP",
    "TMP",
    "TMPDIR",
  ]) {
    const value = baseEnv[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

export async function readAndVerifyTarballManifest(
  tarballDir: string,
  expectedTag: string,
  hostTarget: ReleaseTarget,
): Promise<{
  manifest: TarballManifest;
  metaTarballPath: string;
  platformTarballPath: string;
}> {
  const { tag, version } = parseReleaseTag(expectedTag);
  const manifestPath = join(tarballDir, "tarballs.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as TarballManifest;
  assert.equal(manifest.tag, tag, `Manifest tag mismatch: expected ${tag}, got ${manifest.tag}`);
  assert.equal(
    manifest.version,
    version,
    `Manifest version mismatch: expected ${version}, got ${manifest.version}`,
  );

  const metaEntry = manifest.packages.find((entry) => entry.target === "meta");
  assert(metaEntry !== undefined, "Missing meta tarball in tarballs.json");
  assert.equal(metaEntry.name, NPM_META_PACKAGE, "Unexpected meta package name in tarballs.json");
  assertValidTarballFilename(metaEntry.filename);

  const platformEntry = manifest.packages.find((entry) => entry.target === hostTarget);
  assert(platformEntry !== undefined, `Missing ${hostTarget} tarball in tarballs.json`);
  assert.equal(
    platformEntry.name,
    NPM_PLATFORM_PACKAGES[hostTarget].name,
    `Unexpected ${hostTarget} package name in tarballs.json`,
  );
  assertValidTarballFilename(platformEntry.filename);

  const metaTarballPath = join(tarballDir, metaEntry.filename);
  const platformTarballPath = join(tarballDir, platformEntry.filename);

  for (const [entry, filePath] of [
    [metaEntry, metaTarballPath],
    [platformEntry, platformTarballPath],
  ] as const) {
    const hashes = await computeTarballHashes(filePath);
    assert.equal(hashes.integrity, entry.integrity, `Integrity mismatch for ${entry.filename}`);
  }

  return { manifest, metaTarballPath, platformTarballPath };
}

async function runCommand(
  cmd: string[],
  cwd: string,
  env: Record<string, string>,
  timeout = 120_000,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const child = Bun.spawn(cmd, {
    cwd,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout,
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
}

function invokeInstalledBin(binPath: string, args: string[], platform: NodeJS.Platform): string[] {
  if (platform === "win32") {
    return ["cmd.exe", "/d", "/c", binPath, ...args];
  }
  return [binPath, ...args];
}

export async function smokeInstallNpmTarballs(options: SmokeNpmOptions): Promise<void> {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const hostTarget = detectHostTarget(platform, arch);
  const { manifest, metaTarballPath, platformTarballPath } = await readAndVerifyTarballManifest(
    options.tarballDir,
    options.tag,
    hostTarget,
  );
  const { version } = manifest;
  const smokeEnv = buildIsolatedSmokeEnv();
  const registryUrl = options.registryUrl ?? UNREACHABLE_REGISTRY_URL;

  // 1. Install meta + matching platform tarball offline without contacting any npm registry.
  const fullDir = await mkdtemp(join(tmpdir(), "capacities-npm-smoke-"));
  const runDir = await mkdtemp(join(tmpdir(), "capacities-npm-run-"));
  const missingDir = await mkdtemp(join(tmpdir(), "capacities-npm-missing-"));
  const cacheDir = await mkdtemp(join(tmpdir(), "capacities-npm-cache-"));
  try {
    await writeFile(
      join(fullDir, "package.json"),
      JSON.stringify({ name: "smoke", private: true }),
    );
    const installFull = await runCommand(
      buildNpmCommandArgs(
        [
          "install",
          "--offline",
          "--registry",
          registryUrl,
          "--cache",
          cacheDir,
          "--no-audit",
          "--no-fund",
          "--ignore-scripts",
          "--omit=optional",
          platformTarballPath,
          metaTarballPath,
        ],
        options.npmCommand,
        platform,
      ),
      fullDir,
      smokeEnv,
    );
    assert.equal(
      installFull.exitCode,
      0,
      `npm install (full) failed:\n${installFull.stdout}\n${installFull.stderr}`,
    );

    const fullBin = installedBinPath(fullDir, platform);
    await writeFile(join(runDir, "package.json"), JSON.stringify({ version: "99.99.99" }));

    const verPlain = await runCommand(
      invokeInstalledBin(fullBin, ["--version"], platform),
      runDir,
      smokeEnv,
      15_000,
    );
    assert.equal(verPlain.exitCode, 0, `--version failed: ${verPlain.stderr}`);
    assert.equal(verPlain.stderr, "");
    assert.equal(verPlain.stdout, `${version}\n`);

    const verJson = await runCommand(
      invokeInstalledBin(fullBin, ["version"], platform),
      runDir,
      smokeEnv,
      15_000,
    );
    assert.equal(verJson.exitCode, 0, `version failed: ${verJson.stderr}`);
    assert.equal(verJson.stderr, "");
    assert.equal(JSON.parse(verJson.stdout).version, version);

    const schema1 = await runCommand(
      invokeInstalledBin(fullBin, ["schema"], platform),
      runDir,
      smokeEnv,
      15_000,
    );
    assert.equal(schema1.exitCode, 0, `schema failed: ${schema1.stderr}`);
    assert.equal(schema1.stderr, "");
    assert.equal(JSON.parse(schema1.stdout).version, version);

    const schema2 = await runCommand(
      invokeInstalledBin(fullBin, ["schema"], platform),
      runDir,
      smokeEnv,
      15_000,
    );
    assert.equal(schema2.exitCode, 0);
    assert.equal(schema2.stdout, schema1.stdout);

    // 2. Install only meta tarball (--omit=optional) and assert structured JSON launcher error.
    await writeFile(
      join(missingDir, "package.json"),
      JSON.stringify({ name: "smoke-missing", private: true }),
    );
    const installMissing = await runCommand(
      buildNpmCommandArgs(
        [
          "install",
          "--offline",
          "--registry",
          registryUrl,
          "--cache",
          cacheDir,
          "--no-audit",
          "--no-fund",
          "--ignore-scripts",
          "--omit=optional",
          metaTarballPath,
        ],
        options.npmCommand,
        platform,
      ),
      missingDir,
      smokeEnv,
    );
    assert.equal(
      installMissing.exitCode,
      0,
      `npm install (missing-optional) failed:\n${installMissing.stdout}\n${installMissing.stderr}`,
    );

    const missingBin = installedBinPath(missingDir, platform);
    const missingRun = await runCommand(
      invokeInstalledBin(missingBin, ["--version"], platform),
      runDir,
      smokeEnv,
      15_000,
    );
    assert.equal(missingRun.exitCode, 1, "Expected exit code 1 when platform package is missing");
    assert.equal(missingRun.stdout, "", "stdout must stay empty on launcher error");
    const parsedError = JSON.parse(missingRun.stderr.trim()) as {
      error: { code: string; exitCode: number; retryable: boolean };
    };
    assert.equal(parsedError.error.code, "unsupported_platform");
    assert.equal(parsedError.error.exitCode, 1);
    assert.equal(parsedError.error.retryable, false);
  } finally {
    await rm(fullDir, { recursive: true, force: true });
    await rm(runDir, { recursive: true, force: true });
    await rm(missingDir, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const tag = process.argv[2] ?? "";
  const tarballDir = resolveReleaseDirectory(process.argv[3] ?? "dist/npm-tarballs");
  await smokeInstallNpmTarballs({ tag, tarballDir: resolve(tarballDir) });
  console.log(`npm tarball install smoke test passed for ${tag} (${detectHostTarget()}).`);
}
