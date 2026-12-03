import { describe, expect, test } from "bun:test";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { NPM_PLATFORM_PACKAGES, TARGETS } from "./release";
import { detectHostTarget } from "./smoke-npm";

const LAUNCHER_SOURCE = resolve(import.meta.dir, "../npm/bin/capacities.js");

function hostPackageInfo(): { pkg: string; bin: string } {
  const descriptor = NPM_PLATFORM_PACKAGES[detectHostTarget()];
  return { pkg: descriptor.name, bin: descriptor.binaryFilename };
}

async function createLauncherFixture(
  options: { withPlatformPackage?: boolean; platformVersion?: string } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), "capacities-launcher-"));
  const metaDir = join(dir, "meta");
  const binDir = join(metaDir, "bin");
  await mkdir(binDir, { recursive: true });
  await writeFile(
    join(metaDir, "package.json"),
    JSON.stringify({ name: "@devmarkpro/capacities-cli", version: "0.1.0", type: "commonjs" }),
  );
  const launcherPath = join(binDir, "capacities.js");
  await copyFile(LAUNCHER_SOURCE, launcherPath);

  let platformBinPath: string | undefined;
  if (options.withPlatformPackage) {
    const { pkg, bin } = hostPackageInfo();
    const pkgDir = join(metaDir, "node_modules", ...pkg.split("/"));
    await mkdir(join(pkgDir, "bin"), { recursive: true });
    await writeFile(
      join(pkgDir, "package.json"),
      JSON.stringify({ name: pkg, version: options.platformVersion ?? "0.1.0" }),
    );
    platformBinPath = join(pkgDir, "bin", bin);
  }
  return { dir, metaDir, launcherPath, platformBinPath };
}

async function runNode(args: string[], cwd: string) {
  const child = Bun.spawn(["node", ...args], {
    cwd,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 10_000,
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
}

describe("npm CJS launcher", () => {
  test("passes stdout, stderr, arguments, and exit status through unchanged", async () => {
    const fixture = await createLauncherFixture({ withPlatformPackage: true });
    try {
      if (!fixture.platformBinPath) throw new Error("Missing platformBinPath");
      if (process.platform === "win32") {
        const script = `process.stdout.write(JSON.stringify({ argv: process.argv.slice(2) }) + "\\n"); process.stderr.write("warn\\n"); process.exit(3);`;
        const helper = join(fixture.dir, "helper.ts");
        await writeFile(helper, script);
        const build = Bun.spawnSync([
          process.execPath,
          "build",
          helper,
          "--compile",
          "--outfile",
          fixture.platformBinPath,
        ]);
        expect(build.exitCode).toBe(0);
      } else {
        await writeFile(
          fixture.platformBinPath,
          `#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ argv: process.argv.slice(2) }) + "\\n");\nprocess.stderr.write("warn\\n");\nprocess.exit(3);\n`,
        );
        await chmod(fixture.platformBinPath, 0o755);
      }

      const res = await runNode([fixture.launcherPath, "space", "get", "--json"], fixture.dir);
      expect(res.exitCode).toBe(3);
      expect(JSON.parse(res.stdout)).toEqual({ argv: ["space", "get", "--json"] });
      expect(res.stderr).toBe("warn\n");
    } finally {
      await rm(fixture.dir, { recursive: true, force: true });
    }
  }, 60_000);

  test("forwards SIGTERM to the native child process instead of leaving an orphan", async () => {
    if (process.platform === "win32") return;

    const fixture = await createLauncherFixture({ withPlatformPackage: true });
    try {
      if (!fixture.platformBinPath) throw new Error("Missing platformBinPath");
      const signalFile = join(fixture.dir, "child-signal.txt");
      const readyFile = join(fixture.dir, "child-ready.txt");
      await writeFile(
        fixture.platformBinPath,
        `#!/usr/bin/env node
const fs = require("node:fs");
process.on("SIGTERM", () => {
  fs.writeFileSync(${JSON.stringify(signalFile)}, "SIGTERM");
  process.exit(0);
});
fs.writeFileSync(${JSON.stringify(readyFile)}, String(process.pid));
setTimeout(() => process.exit(1), 15000);
`,
      );
      await chmod(fixture.platformBinPath, 0o755);

      const proc = Bun.spawn(["node", fixture.launcherPath], {
        cwd: fixture.dir,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });

      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline) {
        if (await Bun.file(readyFile).exists()) break;
        await Bun.sleep(25);
      }
      expect(await Bun.file(readyFile).exists()).toBe(true);

      proc.kill("SIGTERM");
      const code = await proc.exited;
      expect(code).toBe(0);
      expect(await readFile(signalFile, "utf8")).toBe("SIGTERM");
    } finally {
      await rm(fixture.dir, { recursive: true, force: true });
    }
  }, 30_000);

  test("rejects mismatched platform package version instead of executing another version", async () => {
    const fixture = await createLauncherFixture({
      withPlatformPackage: true,
      platformVersion: "0.0.9",
    });
    try {
      const res = await runNode([fixture.launcherPath, "--version"], fixture.dir);
      expect(res.exitCode).toBe(1);
      expect(res.stdout).toBe("");
      const parsed = JSON.parse(res.stderr.trim());
      expect(parsed.error.code).toBe("unsupported_platform");
      expect(parsed.error.details.errorCode).toBe("VERSION_MISMATCH");
      expect(parsed.error.details.expectedVersion).toBe("0.1.0");
      expect(parsed.error.details.resolvedVersion).toBe("0.0.9");
    } finally {
      await rm(fixture.dir, { recursive: true, force: true });
    }
  });

  test("emits structured JSON error on stderr with empty stdout when optional package is missing", async () => {
    const fixture = await createLauncherFixture({ withPlatformPackage: false });
    try {
      const res = await runNode([fixture.launcherPath, "version"], fixture.dir);
      expect(res.exitCode).toBe(1);
      expect(res.stdout).toBe("");
      const parsed = JSON.parse(res.stderr.trim());
      expect(parsed.error.code).toBe("unsupported_platform");
      expect(parsed.error.exitCode).toBe(1);
      expect(parsed.error.retryable).toBe(false);
      expect(parsed.error.hint).toContain("--no-optional");
      expect(parsed.error.details.packageName).toBe(hostPackageInfo().pkg);
    } finally {
      await rm(fixture.dir, { recursive: true, force: true });
    }
  });

  test("emits human-readable text error without JSON when --pretty or --output text is passed", async () => {
    const fixture = await createLauncherFixture({ withPlatformPackage: false });
    try {
      for (const flagArgs of [["--pretty"], ["--output", "text"], ["--output=text"]]) {
        const res = await runNode([fixture.launcherPath, "version", ...flagArgs], fixture.dir);
        expect(res.exitCode).toBe(1);
        expect(res.stdout).toBe("");
        expect(res.stderr).toContain("Error [unsupported_platform]:");
        expect(res.stderr).toContain("Hint:");
        expect(() => JSON.parse(res.stderr)).toThrow();
      }
      // Conflicting output flags fall back to JSON, trailing --output stays JSON, and flags after "--" stay JSON.
      for (const flagArgs of [
        ["--pretty", "--json"],
        ["--json", "--pretty"],
        ["--pretty", "--output=json"],
        ["--", "--pretty"],
        ["--output"],
      ]) {
        const res = await runNode([fixture.launcherPath, "version", ...flagArgs], fixture.dir);
        expect(res.exitCode).toBe(1);
        expect(res.stdout).toBe("");
        expect(JSON.parse(res.stderr.trim()).error.code).toBe("unsupported_platform");
      }
      // Also runs cleanly under Bun directly (Node/Bun-agnostic CJS).
      // Pass --no-install so Bun does not auto-install the published platform package from npm.
      const bunChild = Bun.spawn(
        [process.execPath, "--no-install", fixture.launcherPath, "version"],
        {
          cwd: fixture.dir,
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
          timeout: 10_000,
        },
      );
      const [bunOut, bunErr, bunCode] = await Promise.all([
        new Response(bunChild.stdout).text(),
        new Response(bunChild.stderr).text(),
        bunChild.exited,
      ]);
      expect(bunCode).toBe(1);
      expect(bunOut).toBe("");
      expect(JSON.parse(bunErr.trim()).error.code).toBe("unsupported_platform");
    } finally {
      await rm(fixture.dir, { recursive: true, force: true });
    }
  });

  test("maps spawn ENOENT failure to structured error on stderr with empty stdout", async () => {
    const fixture = await createLauncherFixture({ withPlatformPackage: true });
    try {
      // Package exists, but binary file inside bin/ does not exist -> ENOENT on spawn.
      const res = await runNode([fixture.launcherPath, "--version"], fixture.dir);
      expect(res.exitCode).toBe(1);
      expect(res.stdout).toBe("");
      const parsed = JSON.parse(res.stderr.trim());
      expect(parsed.error.code).toBe("unsupported_platform");
      expect(parsed.error.details.errorCode).toBe("ENOENT");
      if (process.platform === "linux") {
        expect(parsed.error.message).toContain("glibc");
      }
    } finally {
      await rm(fixture.dir, { recursive: true, force: true });
    }
  });

  test("handles unsupported platforms, termination signals, and EACCES via exported runLauncher", async () => {
    const fixture = await createLauncherFixture({ withPlatformPackage: false });
    try {
      const script = `
        const { EventEmitter } = require("node:events");
        const { PLATFORMS, runLauncher } = require(${JSON.stringify(fixture.launcherPath)});
        (async () => {
          const chunks = [];
          const stderr = { write: (s) => chunks.push(s) };
          const code1 = await runLauncher({ platform: "win32", arch: "arm64", args: ["--json"], stderr });
          const err1 = JSON.parse(chunks.join(""));

          let killedWith = null;
          const code2 = await runLauncher({
            platform: "linux",
            arch: "x64",
            args: [],
            stderr: { write: () => {} },
            expectedVersion: "0.1.0",
            resolvePackage: () => "/tmp/fake/package.json",
            readPackageJson: () => ({ version: "0.1.0" }),
            spawn: () => {
              const child = new EventEmitter();
              child.kill = () => {};
              setImmediate(() => child.emit("exit", null, "SIGTERM"));
              return child;
            },
            killSelf: (sig) => { killedWith = sig; },
          });

          const eaccesChunks = [];
          const code3 = await runLauncher({
            platform: "linux",
            arch: "x64",
            args: ["--version"],
            stderr: { write: (s) => eaccesChunks.push(s) },
            expectedVersion: "0.1.0",
            resolvePackage: () => "/tmp/fake/package.json",
            readPackageJson: () => ({ version: "0.1.0" }),
            spawn: () => {
              const child = new EventEmitter();
              child.kill = () => {};
              setImmediate(() =>
                child.emit("error", Object.assign(new Error("permission denied"), { code: "EACCES" })),
              );
              return child;
            },
          });
          const err3 = JSON.parse(eaccesChunks.join(""));

          const syncErrChunks = [];
          const code4 = await runLauncher({
            platform: "linux",
            arch: "x64",
            args: ["--version"],
            stderr: { write: (s) => syncErrChunks.push(s) },
            expectedVersion: "0.1.0",
            resolvePackage: () => "/tmp/fake/package.json",
            readPackageJson: () => ({ version: "0.1.0" }),
            spawn: () => {
              throw Object.assign(new Error("invalid argument"), { code: "EINVAL" });
            },
          });
          const err4 = JSON.parse(syncErrChunks.join(""));

          const invalidMetaChunks = [];
          const code5 = await runLauncher({
            platform: "linux",
            arch: "x64",
            args: ["--version"],
            stderr: { write: (s) => invalidMetaChunks.push(s) },
            expectedVersion: null,
            resolvePackage: () => "/tmp/fake/package.json",
            readPackageJson: () => ({ version: "0.1.0" }),
          });
          const err5 = JSON.parse(invalidMetaChunks.join(""));

          process.stdout.write(JSON.stringify({ platforms: PLATFORMS, code1, err1, code2, killedWith, code3, err3, code4, err4, code5, err5 }));
        })();
      `;
      const res = await runNode(["-e", script], fixture.dir);
      expect(res.exitCode).toBe(0);
      expect(res.stderr).toBe("");
      const out = JSON.parse(res.stdout);
      const expectedPlatforms = Object.fromEntries(
        TARGETS.map((target) => {
          const d = NPM_PLATFORM_PACKAGES[target];
          return [`${d.os[0]}:${d.cpu[0]}`, { pkg: d.name, bin: d.binaryFilename }];
        }),
      );
      expect(out.platforms).toEqual(expectedPlatforms);
      expect(out.code1).toBe(1);
      expect(out.err1.error.code).toBe("unsupported_platform");
      expect(out.err1.error.details.platform).toBe("win32");
      expect(out.err1.error.details.arch).toBe("arm64");
      expect(out.killedWith).toBe("SIGTERM");
      expect(out.code2).toBeGreaterThan(128);
      expect(out.code3).toBe(1);
      expect(out.err3.error.code).toBe("unsupported_platform");
      expect(out.err3.error.details.errorCode).toBe("EACCES");
      expect(out.err3.error.message).not.toContain("glibc");
      expect(out.code4).toBe(1);
      expect(out.err4.error.code).toBe("unsupported_platform");
      expect(out.err4.error.details.errorCode).toBe("EINVAL");
      expect(out.code5).toBe(1);
      expect(out.err5.error.code).toBe("unsupported_platform");
      expect(out.err5.error.details.errorCode).toBe("INVALID_META_MANIFEST");
    } finally {
      await rm(fixture.dir, { recursive: true, force: true });
    }
  });
});
