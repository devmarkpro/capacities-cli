import { describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { artifactName, TARGETS } from "./release";
import {
  buildIsolatedSmokeEnv,
  detectHostTarget,
  installedBinPath,
  readAndVerifyTarballManifest,
  smokeInstallNpmTarballs,
} from "./smoke-npm";
import { stageNpmPackages } from "./stage-npm";

const REPO_ROOT = resolve(import.meta.dir, "..");

describe("npm tarball smoke verification", () => {
  test("detectHostTarget maps OS and architecture and rejects unsupported hosts", () => {
    expect(detectHostTarget("darwin", "arm64")).toBe("darwin-arm64");
    expect(detectHostTarget("darwin", "x64")).toBe("darwin-x64");
    expect(detectHostTarget("linux", "x64")).toBe("linux-x64");
    expect(detectHostTarget("linux", "arm64")).toBe("linux-arm64");
    expect(detectHostTarget("win32", "x64")).toBe("windows-x64");
    expect(() => detectHostTarget("win32", "arm64")).toThrow();
  });

  test("installedBinPath uses .cmd on Windows and plain capacities on Unix", () => {
    expect(installedBinPath("/tmp/prefix", "linux")).toBe(
      join("/tmp/prefix", "node_modules", ".bin", "capacities"),
    );
    expect(installedBinPath("/tmp/prefix", "win32")).toBe(
      join("/tmp/prefix", "node_modules", ".bin", "capacities.cmd"),
    );
  });

  test("buildIsolatedSmokeEnv disables keychain and sets version decoys", () => {
    const env = buildIsolatedSmokeEnv({ PATH: "/usr/bin", CAPACITIES_API_TOKEN: "cap-api-secret" });
    expect(env.CAPACITIES_NO_KEYCHAIN).toBe("1");
    expect(env.CAPACITIES_API_URL).toBe("http://127.0.0.1:9");
    expect(env.npm_package_version).toBe("99.99.99");
    expect(env.PATH).toBe("/usr/bin");
    expect(env.CAPACITIES_API_TOKEN).toBeUndefined();
  });

  test("installs staged tarballs locally and verifies CLI execution and missing-optional error", async () => {
    const work = await mkdtemp(join(tmpdir(), "capacities-smoke-npm-test-"));
    try {
      const releaseDir = join(work, "release");
      const stageDir = join(work, "npm");
      const tarballDir = join(work, "tarballs");
      await mkdir(releaseDir, { recursive: true });

      const tag = "v0.3.0-rc.1";
      const version = "0.3.0-rc.1";
      const hostTarget = detectHostTarget();

      for (const target of TARGETS) {
        const outPath = join(releaseDir, artifactName(tag, target));
        if (target === hostTarget && process.platform === "win32") {
          const helper = join(work, "fake-cli.ts");
          await writeFile(
            helper,
            `const arg = process.argv[2];
if (arg === "--version") process.stdout.write(${JSON.stringify(`${version}\n`)});
else if (arg === "version") process.stdout.write(JSON.stringify({ version: ${JSON.stringify(version)} }) + "\\n");
else if (arg === "schema") process.stdout.write(JSON.stringify({ version: ${JSON.stringify(version)}, commands: [] }) + "\\n");
else process.exit(2);
`,
          );
          const build = Bun.spawnSync([
            process.execPath,
            "build",
            helper,
            "--compile",
            "--outfile",
            outPath,
          ]);
          expect(build.exitCode).toBe(0);
        } else if (target === hostTarget) {
          await writeFile(
            outPath,
            `#!/usr/bin/env node
const arg = process.argv[2];
if (arg === "--version") process.stdout.write(${JSON.stringify(`${version}\n`)});
else if (arg === "version") process.stdout.write(JSON.stringify({ version: ${JSON.stringify(version)} }) + "\\n");
else if (arg === "schema") process.stdout.write(JSON.stringify({ version: ${JSON.stringify(version)}, commands: [] }) + "\\n");
else process.exit(2);
`,
          );
          await chmod(outPath, 0o755);
        } else {
          await writeFile(outPath, `fixture-${target}\n`);
        }
      }

      await stageNpmPackages({
        tag,
        releaseDir,
        stageDir,
        tarballDir,
        repoRoot: REPO_ROOT,
      });

      const verified = await readAndVerifyTarballManifest(tarballDir, tag, hostTarget);
      expect(verified.manifest.version).toBe(version);

      // Verify both local installs complete offline with zero registry requests,
      // even when non-host optional platform packages are not present locally.
      let registryRequests = 0;
      const spyRegistry = Bun.serve({
        port: 0,
        fetch() {
          registryRequests += 1;
          return new Response("Not Found", { status: 404 });
        },
      });
      try {
        await smokeInstallNpmTarballs({
          tag,
          tarballDir,
          registryUrl: `http://127.0.0.1:${spyRegistry.port}/`,
        });
      } finally {
        spyRegistry.stop(true);
      }
      expect(registryRequests).toBe(0);

      // Tampering with a tarball fails integrity check before installation.
      await writeFile(verified.metaTarballPath, "corrupted-bytes");
      await expect(readAndVerifyTarballManifest(tarballDir, tag, hostTarget)).rejects.toThrow(
        "Integrity mismatch",
      );
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }, 60_000);
});
