import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, realpathSync } from "node:fs";
import { chmod, copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { publint } from "publint";
import { formatMessage } from "publint/utils";
import { compareCodeUnits } from "../src/core/compare";
import {
  artifactName,
  NPM_META_PACKAGE,
  NPM_PLATFORM_PACKAGES,
  NPM_REGISTRY_URL,
  type NpmDistTag,
  npmDistTag,
  parseReleaseTag,
  type ReleaseTarget,
  TARGETS,
} from "./release";
import { resolveReleaseDirectory } from "./release-checksums";

export interface RootPackageMetadata {
  readonly name: string;
  readonly version: string;
  readonly private?: boolean;
  readonly description: string;
  readonly keywords?: readonly string[];
  readonly homepage?: string;
  readonly bugs?: { readonly url: string };
  readonly repository: { readonly type: string; readonly url: string };
  readonly license: string;
  readonly author: string;
}

export interface StagedPackageJson {
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly keywords?: readonly string[];
  readonly homepage?: string;
  readonly bugs?: { readonly url: string };
  readonly repository: { readonly type: string; readonly url: string };
  readonly license: string;
  readonly author: string;
  readonly type?: "commonjs";
  readonly bin?: Readonly<Record<string, string>>;
  readonly os?: readonly string[];
  readonly cpu?: readonly string[];
  readonly libc?: readonly string[];
  readonly engines?: Readonly<Record<string, string>>;
  readonly files: readonly string[];
  readonly optionalDependencies?: Readonly<Record<string, string>>;
  readonly publishConfig: {
    readonly access: "public";
    readonly registry: string;
  };
}

export interface TarballEntry {
  readonly name: string;
  readonly version: string;
  readonly target: ReleaseTarget | "meta";
  readonly filename: string;
  readonly integrity: string;
  readonly shasum: string;
  readonly size: number;
  readonly files: readonly string[];
}

export interface TarballManifest {
  readonly tag: string;
  readonly version: string;
  readonly prerelease: boolean;
  readonly distTag: NpmDistTag;
  readonly registry: string;
  readonly packages: readonly TarballEntry[];
}

export interface StageNpmOptions {
  readonly tag: string;
  readonly releaseDir: string;
  readonly stageDir: string;
  readonly tarballDir: string;
  readonly repoRoot?: string;
  readonly npmCommand?: string;
}

export function assertValidTarballFilename(filename: string): void {
  assert(
    filename.length > 0 &&
      filename === basename(filename) &&
      !filename.includes("/") &&
      !filename.includes("\\") &&
      filename.endsWith(".tgz"),
    `Invalid tarball filename: ${filename}`,
  );
}

export function buildNpmCommandArgs(
  args: readonly string[],
  npmCommand?: string,
  platform: NodeJS.Platform = process.platform,
  which: (cmd: string) => string | null = (cmd) => Bun.which(cmd),
  fileExists: (path: string) => boolean = existsSync,
): string[] {
  if (npmCommand !== undefined) {
    if (platform === "win32" && /\.(?:cmd|bat)$/i.test(npmCommand)) {
      return ["cmd.exe", "/d", "/c", npmCommand, ...args];
    }
    return [npmCommand, ...args];
  }
  if (platform === "win32") {
    const nodePath = which("node");
    if (nodePath) {
      const npmCliJs = join(dirname(nodePath), "node_modules", "npm", "bin", "npm-cli.js");
      if (fileExists(npmCliJs)) {
        return [nodePath, npmCliJs, ...args];
      }
    }
    return ["cmd.exe", "/d", "/c", "npm.cmd", ...args];
  }
  return [which("npm") ?? "npm", ...args];
}

export function buildPlatformPackageJson(
  rootPkg: RootPackageMetadata,
  target: ReleaseTarget,
  version: string,
): StagedPackageJson {
  const descriptor = NPM_PLATFORM_PACKAGES[target];
  return {
    name: descriptor.name,
    version,
    description: `${rootPkg.description} (${target} binary)`,
    ...(rootPkg.keywords ? { keywords: [...rootPkg.keywords] } : {}),
    ...(rootPkg.homepage ? { homepage: rootPkg.homepage } : {}),
    ...(rootPkg.bugs ? { bugs: { url: rootPkg.bugs.url } } : {}),
    repository: { type: rootPkg.repository.type, url: rootPkg.repository.url },
    license: rootPkg.license,
    author: rootPkg.author,
    os: [...descriptor.os],
    cpu: [...descriptor.cpu],
    ...(descriptor.libc ? { libc: [...descriptor.libc] } : {}),
    files: [`bin/${descriptor.binaryFilename}`, "LICENSE"],
    publishConfig: {
      access: "public",
      registry: NPM_REGISTRY_URL,
    },
  };
}

export function buildMetaPackageJson(
  rootPkg: RootPackageMetadata,
  version: string,
): StagedPackageJson {
  const optionalDependencies: Record<string, string> = {};
  for (const target of TARGETS) {
    optionalDependencies[NPM_PLATFORM_PACKAGES[target].name] = version;
  }
  return {
    name: NPM_META_PACKAGE,
    version,
    description: rootPkg.description,
    ...(rootPkg.keywords ? { keywords: [...rootPkg.keywords] } : {}),
    ...(rootPkg.homepage ? { homepage: rootPkg.homepage } : {}),
    ...(rootPkg.bugs ? { bugs: { url: rootPkg.bugs.url } } : {}),
    repository: { type: rootPkg.repository.type, url: rootPkg.repository.url },
    license: rootPkg.license,
    author: rootPkg.author,
    type: "commonjs",
    bin: {
      capacities: "bin/capacities.js",
    },
    engines: {
      node: ">=18",
    },
    files: ["bin/capacities.js", "README.md", "LICENSE"],
    optionalDependencies,
    publishConfig: {
      access: "public",
      registry: NPM_REGISTRY_URL,
    },
  };
}

export function verifyStagedManifests(
  metaPkg: Record<string, unknown>,
  platformPkgs: readonly Record<string, unknown>[],
  expectedVersion: string,
  expectedRepoUrl: string,
): void {
  const allPackages = [...platformPkgs, metaPkg];
  for (const pkg of allPackages) {
    assert.equal("private" in pkg, false, `Staged package ${String(pkg.name)} must not be private`);
    assert.equal(
      "scripts" in pkg,
      false,
      `Staged package ${String(pkg.name)} must not define lifecycle scripts`,
    );
    assert.equal(
      "dependencies" in pkg,
      false,
      `Staged package ${String(pkg.name)} must not declare runtime dependencies`,
    );
    assert.equal(pkg.version, expectedVersion, `Version mismatch on ${String(pkg.name)}`);
    assert.equal(
      typeof pkg.name === "string" && pkg.name.startsWith("@devmarkpro/capacities-cli"),
      true,
      `Unexpected package scope: ${String(pkg.name)}`,
    );
    assert.equal(
      typeof pkg.description === "string" &&
        pkg.description.toLowerCase().includes("not affiliated"),
      true,
      `Missing non-affiliation notice in ${String(pkg.name)}`,
    );
    assert.deepEqual(pkg.publishConfig, {
      access: "public",
      registry: NPM_REGISTRY_URL,
    });
    assert.deepEqual(pkg.repository, {
      type: "git",
      url: expectedRepoUrl,
    });
  }

  assert.equal(metaPkg.name, NPM_META_PACKAGE);
  assert.deepEqual(metaPkg.bin, { capacities: "bin/capacities.js" });
  const expectedOptional: Record<string, string> = {};
  for (const target of TARGETS) {
    expectedOptional[NPM_PLATFORM_PACKAGES[target].name] = expectedVersion;
  }
  assert.deepEqual(
    metaPkg.optionalDependencies,
    expectedOptional,
    "Meta optionalDependencies must exact-pin all five platform packages",
  );
  assert.equal(platformPkgs.length, TARGETS.length);
  for (const pkg of platformPkgs) {
    assert.equal("bin" in pkg, false, `Platform package ${String(pkg.name)} must not expose bin`);
  }
}

export async function computeTarballHashes(
  filePath: string,
): Promise<{ integrity: string; shasum: string; size: number }> {
  const info = await stat(filePath);
  const sha512 = createHash("sha512");
  const sha1 = createHash("sha1");
  for await (const chunk of createReadStream(filePath)) {
    sha512.update(chunk);
    sha1.update(chunk);
  }
  return {
    integrity: `sha512-${sha512.digest("base64")}`,
    shasum: sha1.digest("hex"),
    size: info.size,
  };
}

interface NpmPackResultItem {
  filename: string;
  integrity?: string;
  shasum?: string;
  files?: { path: string }[];
}

export async function packStagedPackage(
  packageDir: string,
  tarballDir: string,
  expectedFiles: readonly string[],
  npmCommand?: string,
): Promise<{ filename: string; integrity: string; shasum: string; size: number; files: string[] }> {
  const proc = Bun.spawn(
    buildNpmCommandArgs(
      ["pack", "--json", "--ignore-scripts", "--pack-destination", tarballDir],
      npmCommand,
    ),
    {
      cwd: packageDir,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: 120_000,
    },
  );
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  assert.equal(exitCode, 0, `npm pack failed in ${packageDir}: ${stderr}`);
  const parsed = JSON.parse(stdout) as NpmPackResultItem[];
  assert.equal(parsed.length, 1, `Expected 1 packed tarball from ${packageDir}`);
  const packed = parsed[0];
  assert(packed !== undefined, "Missing packed tarball result from npm pack");
  assert.equal(typeof packed.filename, "string", "Missing tarball filename from npm pack");
  assertValidTarballFilename(packed.filename);

  const actualFiles = (packed.files ?? []).map((entry) => entry.path).sort(compareCodeUnits);
  assert.deepEqual(
    actualFiles,
    [...expectedFiles].sort(compareCodeUnits),
    `Unexpected file list in tarball ${packed.filename}: ${actualFiles.join(", ")}`,
  );

  const tarballPath = join(tarballDir, packed.filename);
  const hashes = await computeTarballHashes(tarballPath);
  if (packed.integrity) {
    assert.equal(packed.integrity, hashes.integrity, `Integrity mismatch for ${packed.filename}`);
  }
  if (packed.shasum) {
    assert.equal(packed.shasum, hashes.shasum, `Shasum mismatch for ${packed.filename}`);
  }
  return {
    filename: packed.filename,
    integrity: hashes.integrity,
    shasum: hashes.shasum,
    size: hashes.size,
    files: actualFiles,
  };
}

export async function lintMetaTarball(tarballPath: string): Promise<void> {
  const bytes = await readFile(tarballPath);
  const tarball = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const { messages, pkg } = await publint({
    pack: { tarball },
    strict: true,
    level: "warning",
  });
  if (messages.length > 0) {
    const formatted = messages
      .map((message) => `${message.type} [${message.code}]: ${formatMessage(message, pkg)}`)
      .join("\n");
    throw new Error(`publint failed for ${tarballPath}:\n${formatted}`);
  }
}

export async function stageNpmPackages(options: StageNpmOptions): Promise<TarballManifest> {
  const { tag, version, prerelease } = parseReleaseTag(options.tag);
  const distTag = npmDistTag(prerelease);
  const repoRoot = resolve(options.repoRoot ?? process.cwd());
  const rootPkg = JSON.parse(
    await readFile(join(repoRoot, "package.json"), "utf8"),
  ) as RootPackageMetadata;
  assert.equal(rootPkg.private, true, "Repository root package.json must remain private");

  const launcherSource = join(repoRoot, "npm/bin/capacities.js");
  const readmeSource = join(repoRoot, "README.md");
  const licenseSource = join(repoRoot, "LICENSE");

  await rm(options.stageDir, { recursive: true, force: true });
  await rm(options.tarballDir, { recursive: true, force: true });
  await mkdir(options.stageDir, { recursive: true });
  await mkdir(options.tarballDir, { recursive: true });

  const platformManifests: StagedPackageJson[] = [];
  const platformStageDirs: { target: ReleaseTarget; dir: string; expectedFiles: string[] }[] = [];

  for (const target of TARGETS) {
    const descriptor = NPM_PLATFORM_PACKAGES[target];
    const sourceBinary = join(options.releaseDir, artifactName(tag, target));
    const binaryStat = await stat(sourceBinary);
    assert(binaryStat.isFile() && binaryStat.size > 0, `Missing or empty binary: ${sourceBinary}`);

    const pkgDir = join(options.stageDir, `capacities-cli-${target}`);
    const binDir = join(pkgDir, "bin");
    await mkdir(binDir, { recursive: true });

    const stagedBinary = join(binDir, descriptor.binaryFilename);
    await copyFile(sourceBinary, stagedBinary);
    if (target !== "windows-x64") {
      await chmod(stagedBinary, 0o755);
    }
    await copyFile(licenseSource, join(pkgDir, "LICENSE"));

    const manifest = buildPlatformPackageJson(rootPkg, target, version);
    await writeFile(join(pkgDir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    platformManifests.push(manifest);
    platformStageDirs.push({
      target,
      dir: pkgDir,
      expectedFiles: ["LICENSE", `bin/${descriptor.binaryFilename}`, "package.json"],
    });
  }

  const metaDir = join(options.stageDir, "capacities-cli");
  await mkdir(join(metaDir, "bin"), { recursive: true });
  const stagedLauncher = join(metaDir, "bin/capacities.js");
  await copyFile(launcherSource, stagedLauncher);
  await chmod(stagedLauncher, 0o755);
  await copyFile(readmeSource, join(metaDir, "README.md"));
  await copyFile(licenseSource, join(metaDir, "LICENSE"));

  const metaManifest = buildMetaPackageJson(rootPkg, version);
  await writeFile(join(metaDir, "package.json"), `${JSON.stringify(metaManifest, null, 2)}\n`);

  verifyStagedManifests(
    metaManifest as unknown as Record<string, unknown>,
    platformManifests as unknown as Record<string, unknown>[],
    version,
    rootPkg.repository.url,
  );

  const npmCommand = options.npmCommand;
  const entries: TarballEntry[] = [];

  // Pack platform packages first, then meta package last (matching publish order).
  for (const item of platformStageDirs) {
    const descriptor = NPM_PLATFORM_PACKAGES[item.target];
    const packed = await packStagedPackage(
      item.dir,
      options.tarballDir,
      item.expectedFiles,
      npmCommand,
    );
    entries.push({
      name: descriptor.name,
      version,
      target: item.target,
      filename: packed.filename,
      integrity: packed.integrity,
      shasum: packed.shasum,
      size: packed.size,
      files: packed.files,
    });
  }

  const metaPacked = await packStagedPackage(
    metaDir,
    options.tarballDir,
    ["LICENSE", "README.md", "bin/capacities.js", "package.json"],
    npmCommand,
  );
  await lintMetaTarball(join(options.tarballDir, metaPacked.filename));
  entries.push({
    name: NPM_META_PACKAGE,
    version,
    target: "meta",
    filename: metaPacked.filename,
    integrity: metaPacked.integrity,
    shasum: metaPacked.shasum,
    size: metaPacked.size,
    files: metaPacked.files,
  });

  const manifest: TarballManifest = {
    tag,
    version,
    prerelease,
    distTag,
    registry: NPM_REGISTRY_URL,
    packages: entries,
  };
  await writeFile(
    join(options.tarballDir, "tarballs.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  return manifest;
}

export function resolveWorkspaceOutputDirectory(
  rawDirectory: string,
  baseDirectory = process.cwd(),
): string {
  const resolvedBase = resolve(baseDirectory);
  const canonicalBase = realpathSync(resolvedBase);
  const candidate = resolve(resolvedBase, rawDirectory);
  const resolvedPrefix = resolvedBase.endsWith(sep) ? resolvedBase : `${resolvedBase}${sep}`;
  const safePrefix = canonicalBase.endsWith(sep) ? canonicalBase : `${canonicalBase}${sep}`;
  if (!candidate.startsWith(resolvedPrefix) && !candidate.startsWith(safePrefix)) {
    throw new Error(`Refusing output directory outside workspace: ${rawDirectory}`);
  }
  let ancestor = candidate;
  while (!existsSync(ancestor)) {
    const parent = dirname(ancestor);
    if (parent === ancestor) break;
    ancestor = parent;
  }
  const canonicalAncestor = realpathSync(ancestor);
  if (canonicalAncestor !== canonicalBase && !canonicalAncestor.startsWith(safePrefix)) {
    throw new Error(`Refusing symlinked output directory outside workspace: ${rawDirectory}`);
  }
  return candidate;
}

if (import.meta.main) {
  const tag = process.argv[2];
  const releaseDir = resolveReleaseDirectory(process.argv[3] ?? "dist/release");
  const stageDir = resolveWorkspaceOutputDirectory(process.argv[4] ?? "dist/npm");
  const tarballDir = resolveWorkspaceOutputDirectory(process.argv[5] ?? "dist/npm-tarballs");
  const manifest = await stageNpmPackages({
    tag: tag ?? "",
    releaseDir,
    stageDir,
    tarballDir,
  });
  console.log(
    `Staged and verified ${manifest.packages.length} npm tarballs for ${manifest.tag} (dist-tag: ${manifest.distTag}).`,
  );
}
