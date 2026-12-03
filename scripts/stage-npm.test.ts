import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { artifactName, NPM_META_PACKAGE, NPM_REGISTRY_URL, TARGETS } from "./release";
import {
  assertValidTarballFilename,
  buildMetaPackageJson,
  buildNpmCommandArgs,
  buildPlatformPackageJson,
  computeTarballHashes,
  type RootPackageMetadata,
  resolveWorkspaceOutputDirectory,
  stageNpmPackages,
  verifyStagedManifests,
} from "./stage-npm";

const REPO_ROOT = resolve(import.meta.dir, "..");
const ROOT_PKG = JSON.parse(
  await readFile(join(REPO_ROOT, "package.json"), "utf8"),
) as RootPackageMetadata;

describe("npm package staging", () => {
  test("builds valid public platform and meta manifests while root stays private", () => {
    expect(ROOT_PKG.private).toBe(true);
    const meta = buildMetaPackageJson(ROOT_PKG, "0.2.0-rc.1");
    const platforms = TARGETS.map((target) =>
      buildPlatformPackageJson(ROOT_PKG, target, "0.2.0-rc.1"),
    );

    verifyStagedManifests(
      meta as unknown as Record<string, unknown>,
      platforms as unknown as Record<string, unknown>[],
      "0.2.0-rc.1",
      ROOT_PKG.repository.url,
    );

    expect(meta.type).toBe("commonjs");
    expect(meta.engines).toEqual({ node: ">=18" });
    expect(meta.files).toEqual(["bin/capacities.js", "README.md", "LICENSE"]);
    expect(meta.publishConfig).toEqual({ access: "public", registry: NPM_REGISTRY_URL });
    expect("dependencies" in meta).toBe(false);

    const linuxX64 = platforms.find((pkg) => pkg.name.endsWith("-linux-x64"));
    expect(linuxX64?.libc).toEqual(["glibc"]);
    expect(linuxX64?.os).toEqual(["linux"]);
    expect(linuxX64?.cpu).toEqual(["x64"]);

    const windowsX64 = platforms.find((pkg) => pkg.name.endsWith("-windows-x64"));
    expect(windowsX64?.os).toEqual(["win32"]);
    expect(windowsX64?.files).toEqual(["bin/capacities.exe", "LICENSE"]);
    expect(windowsX64?.libc).toBeUndefined();
  });

  test("verifyStagedManifests rejects private flag, runtime dependencies, range pins, and wrong registry", () => {
    const meta = buildMetaPackageJson(ROOT_PKG, "1.0.0") as unknown as Record<string, unknown>;
    const platforms = TARGETS.map(
      (target) =>
        buildPlatformPackageJson(ROOT_PKG, target, "1.0.0") as unknown as Record<string, unknown>,
    );

    expect(() =>
      verifyStagedManifests(
        { ...meta, private: true },
        platforms,
        "1.0.0",
        ROOT_PKG.repository.url,
      ),
    ).toThrow("must not be private");

    expect(() =>
      verifyStagedManifests(
        { ...meta, dependencies: { zod: "4.6.7" } },
        platforms,
        "1.0.0",
        ROOT_PKG.repository.url,
      ),
    ).toThrow("runtime dependencies");

    expect(() =>
      verifyStagedManifests(
        {
          ...meta,
          optionalDependencies: {
            ...(meta.optionalDependencies as Record<string, string>),
            "@devmarkpro/capacities-cli-linux-x64": "^1.0.0",
          },
        },
        platforms,
        "1.0.0",
        ROOT_PKG.repository.url,
      ),
    ).toThrow("exact-pin");

    expect(() =>
      verifyStagedManifests(
        { ...meta, publishConfig: { access: "public", registry: "https://evil.example/" } },
        platforms,
        "1.0.0",
        ROOT_PKG.repository.url,
      ),
    ).toThrow();
  });

  test("stages all six packages, packs tarballs, passes publint, and writes verified tarballs.json", async () => {
    const work = await mkdtemp(join(tmpdir(), "capacities-stage-npm-"));
    try {
      const releaseDir = join(work, "release");
      const stageDir = join(work, "npm");
      const tarballDir = join(work, "tarballs");
      await mkdir(releaseDir, { recursive: true });

      const tag = "v0.1.0-rc.1";
      for (const target of TARGETS) {
        await writeFile(join(releaseDir, artifactName(tag, target)), `fixture-${target}\n`);
      }

      const manifest = await stageNpmPackages({
        tag,
        releaseDir,
        stageDir,
        tarballDir,
        repoRoot: REPO_ROOT,
      });

      expect(manifest.tag).toBe(tag);
      expect(manifest.version).toBe("0.1.0-rc.1");
      expect(manifest.prerelease).toBe(true);
      expect(manifest.distTag).toBe("next");
      expect(manifest.registry).toBe(NPM_REGISTRY_URL);
      expect(manifest.packages).toHaveLength(6);

      // Platform packages first, meta package last.
      expect(manifest.packages.slice(0, 5).map((entry) => entry.target)).toEqual([...TARGETS]);
      expect(manifest.packages[5]?.target).toBe("meta");
      expect(manifest.packages[5]?.name).toBe(NPM_META_PACKAGE);

      // Every tarball file exists and matches its recorded SHA-512 integrity.
      for (const entry of manifest.packages) {
        const tarballPath = join(tarballDir, entry.filename);
        const hashes = await computeTarballHashes(tarballPath);
        expect(hashes.integrity).toBe(entry.integrity);
        expect(hashes.shasum).toBe(entry.shasum);
        expect(hashes.size).toBe(entry.size);
      }

      // Unix binaries and launcher have executable mode 0755 before packing.
      if (process.platform !== "win32") {
        const linuxBinStat = await stat(join(stageDir, "capacities-cli-linux-x64/bin/capacities"));
        expect(linuxBinStat.mode & 0o777).toBe(0o755);
        const launcherStat = await stat(join(stageDir, "capacities-cli/bin/capacities.js"));
        expect(launcherStat.mode & 0o777).toBe(0o755);
      }

      // tarballs.json on disk matches returned manifest.
      const saved = JSON.parse(await readFile(join(tarballDir, "tarballs.json"), "utf8"));
      expect(saved).toEqual(manifest);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  test("resolveWorkspaceOutputDirectory allows nested paths and rejects escapes", async () => {
    const work = await mkdtemp(join(tmpdir(), "capacities-stage-out-"));
    try {
      expect(resolveWorkspaceOutputDirectory("dist/npm", work)).toBe(join(work, "dist/npm"));
      expect(() => resolveWorkspaceOutputDirectory(".", work)).toThrow("outside workspace");
      expect(() => resolveWorkspaceOutputDirectory("../outside", work)).toThrow(
        "outside workspace",
      );
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  test("buildNpmCommandArgs handles Unix, Windows node+npm-cli.js, and .cmd fallbacks", () => {
    expect(buildNpmCommandArgs(["pack"], undefined, "linux", () => "/usr/bin/npm")).toEqual([
      "/usr/bin/npm",
      "pack",
    ]);
    expect(buildNpmCommandArgs(["pack"], "/custom/npm", "linux")).toEqual(["/custom/npm", "pack"]);
    expect(buildNpmCommandArgs(["pack"], "C:\\tools\\npm.cmd", "win32")).toEqual([
      "cmd.exe",
      "/d",
      "/c",
      "C:\\tools\\npm.cmd",
      "pack",
    ]);
    expect(
      buildNpmCommandArgs(
        ["pack"],
        undefined,
        "win32",
        () => "/nodejs/node.exe",
        () => true,
      ),
    ).toEqual([
      "/nodejs/node.exe",
      join("/nodejs", "node_modules", "npm", "bin", "npm-cli.js"),
      "pack",
    ]);
    expect(
      buildNpmCommandArgs(
        ["pack"],
        undefined,
        "win32",
        () => null,
        () => false,
      ),
    ).toEqual(["cmd.exe", "/d", "/c", "npm.cmd", "pack"]);
  });

  test("assertValidTarballFilename rejects traversal and non-tgz filenames", () => {
    expect(() => assertValidTarballFilename("devmarkpro-capacities-cli-0.1.0.tgz")).not.toThrow();
    expect(() => assertValidTarballFilename("../evil.tgz")).toThrow("Invalid tarball filename");
    expect(() => assertValidTarballFilename("sub/file.tgz")).toThrow("Invalid tarball filename");
    expect(() => assertValidTarballFilename("sub\\file.tgz")).toThrow("Invalid tarball filename");
    expect(() => assertValidTarballFilename("package.zip")).toThrow("Invalid tarball filename");
  });
});
