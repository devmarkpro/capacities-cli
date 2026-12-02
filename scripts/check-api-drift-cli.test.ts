import { afterEach, describe, expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function project() {
  const directory = await mkdtemp(join(tmpdir(), "api-drift-cli-"));
  directories.push(directory);
  for (const file of [
    "scripts/check-api-drift.ts",
    "scripts/api-sdk-contract.ts",
    "scripts/api-sdk-baseline.json",
    "src/api/routes.ts",
    "src/core/compare.ts",
    "test/fixtures/api.ts",
  ]) {
    const destination = join(directory, file);
    await mkdir(dirname(destination), { recursive: true });
    await cp(join(root, file), destination);
  }
  await symlink(join(root, "node_modules"), join(directory, "node_modules"), "junction");
  await Bun.write(
    join(directory, "offline.ts"),
    'globalThis.fetch = () => { throw new Error("unexpected network request"); };',
  );
  return directory;
}

function run(directory: string, args: string[] = []) {
  const result = Bun.spawnSync(
    [
      process.execPath,
      "--preload",
      join(directory, "offline.ts"),
      join(directory, "scripts/check-api-drift.ts"),
      ...args,
    ],
    { cwd: directory, stdout: "pipe", stderr: "pipe" },
  );
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

describe("offline drift check subprocess", () => {
  test("passes without network access and does not rewrite the baseline", async () => {
    const directory = await project();
    const baseline = await Bun.file(join(directory, "scripts/api-sdk-baseline.json")).text();
    expect(run(directory)).toMatchObject({ code: 0, stderr: "" });
    expect(await Bun.file(join(directory, "scripts/api-sdk-baseline.json")).text()).toBe(baseline);
  });

  test("fails with an actionable route diagnostic and empty stdout", async () => {
    const directory = await project();
    const path = join(directory, "src/api/routes.ts");
    await Bun.write(
      path,
      (await Bun.file(path).text()).replace('path: "/space"', 'path: "/removed"'),
    );
    const result = run(directory);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("GET /removed is not in the SDK contract");
    expect(result.stderr).toContain("test/fixtures/api.ts");
  });

  test("reports missing baseline and rejects unexpected arguments", async () => {
    const directory = await project();
    await rm(join(directory, "scripts/api-sdk-baseline.json"));
    expect(run(directory)).toMatchObject({ code: 1, stdout: "" });
    expect(run(directory).stderr).toContain("api-sdk-baseline.json");
    expect(run(directory, ["--unknown"]).stderr).toContain("Usage:");
  });

  test("only writes the baseline on explicit request and produces deterministic content", async () => {
    const directory = await project();
    const baseline = await Bun.file(join(directory, "scripts/api-sdk-baseline.json")).text();
    expect(run(directory, ["--write-baseline"])).toMatchObject({ code: 0, stderr: "" });
    expect(await Bun.file(join(directory, "scripts/api-sdk-baseline.json")).text()).toBe(baseline);
  });

  test("upstream registry failures return nonzero and write an actionable job summary", async () => {
    const directory = await project();
    const summary = join(directory, "summary.md");
    const result = Bun.spawnSync(
      [
        process.execPath,
        "--preload",
        join(directory, "offline.ts"),
        join(root, "scripts/check-api-upstream.ts"),
      ],
      {
        cwd: directory,
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
      },
    );
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toBe("");
    expect(result.stderr.toString()).toContain("unexpected network request");
    const report = await Bun.file(summary).text();
    expect(report).toContain("Upstream SDK check failed");
    expect(report).toContain("No compatibility conclusion can be drawn");
  });

  test("upstream failures bound and sanitize the diagnostic and job summary", async () => {
    const directory = await project();
    const summary = join(directory, "summary.md");
    await Bun.write(
      join(directory, "offline.ts"),
      'globalThis.fetch = () => { throw new Error("\\u001b[31m" + "x".repeat(20000) + "tail-marker\\u001b[0m"); };',
    );
    const result = Bun.spawnSync(
      [
        process.execPath,
        "--preload",
        join(directory, "offline.ts"),
        join(root, "scripts/check-api-upstream.ts"),
      ],
      {
        cwd: directory,
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
      },
    );
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toBe("");
    expect(result.stderr.toString()).toContain("tail-marker");
    const report = await Bun.file(summary).text();
    expect(report.length).toBeLessThan(9000);
    expect(report).not.toContain("\u001b");
    expect(report).toContain("tail-marker");
  });
});
