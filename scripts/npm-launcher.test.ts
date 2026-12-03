import { describe, expect, test } from "bun:test";
import { chmod, copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const LAUNCHER_SOURCE = resolve(import.meta.dir, "../npm/bin/capacities.js");

function hostPackageInfo(): { pkg: string; bin: string } {
  const key = `${process.platform}:${process.arch}`;
  const map: Record<string, { pkg: string; bin: string }> = {
    "darwin:arm64": { pkg: "@devmarkpro/capacities-cli-darwin-arm64", bin: "capacities" },
    "darwin:x64": { pkg: "@devmarkpro/capacities-cli-darwin-x64", bin: "capacities" },
    "linux:x64": { pkg: "@devmarkpro/capacities-cli-linux-x64", bin: "capacities" },
    "linux:arm64": { pkg: "@devmarkpro/capacities-cli-linux-arm64", bin: "capacities" },
    "win32:x64": { pkg: "@devmarkpro/capacities-cli-windows-x64", bin: "capacities.exe" },
  };
  const info = map[key];
  if (!info) throw new Error(`Unsupported test host: ${key}`);
  return info;
}

async function createLauncherFixture(options: { withPlatformPackage?: boolean } = {}) {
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
    await writeFile(join(pkgDir, "package.json"), JSON.stringify({ name: pkg, version: "0.1.0" }));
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
        // Compile a tiny standalone executable on Windows or run via node wrapper script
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
      // Last output flag wins, trailing --output without value stays JSON, and flags after "--" do not switch to text mode.
      for (const flagArgs of [
        ["--pretty", "--json"],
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
      const bunChild = Bun.spawn([process.execPath, fixture.launcherPath, "version"], {
        cwd: fixture.dir,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout: 10_000,
      });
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

  test("handles unsupported platforms and termination signals via exported runLauncher", async () => {
    const fixture = await createLauncherFixture({ withPlatformPackage: false });
    try {
      const script = `
        const { runLauncher } = require(${JSON.stringify(fixture.launcherPath)});
        const chunks = [];
        const stderr = { write: (s) => chunks.push(s) };
        const code1 = runLauncher({ platform: "win32", arch: "arm64", args: ["--json"], stderr });
        const err1 = JSON.parse(chunks.join(""));

        let killedWith = null;
        const code2 = runLauncher({
          platform: "linux",
          arch: "x64",
          args: [],
          stderr: { write: () => {} },
          resolvePackage: () => "/tmp/fake/package.json",
          spawn: () => ({ status: null, signal: "SIGTERM", error: undefined }),
          killSelf: (sig) => { killedWith = sig; },
        });

        const eaccesChunks = [];
        const code3 = runLauncher({
          platform: "linux",
          arch: "x64",
          args: ["--version"],
          stderr: { write: (s) => eaccesChunks.push(s) },
          resolvePackage: () => "/tmp/fake/package.json",
          spawn: () => ({
            status: null,
            signal: null,
            error: Object.assign(new Error("permission denied"), { code: "EACCES" }),
          }),
        });
        const err3 = JSON.parse(eaccesChunks.join(""));

        process.stdout.write(JSON.stringify({ code1, err1, code2, killedWith, code3, err3 }));
      `;
      const res = await runNode(["-e", script], fixture.dir);
      expect(res.exitCode).toBe(0);
      expect(res.stderr).toBe("");
      const out = JSON.parse(res.stdout);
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
    } finally {
      await rm(fixture.dir, { recursive: true, force: true });
    }
  });
});
