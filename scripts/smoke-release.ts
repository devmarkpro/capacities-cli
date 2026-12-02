import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { artifactName, parseReleaseTag, parseTarget } from "./release";

const { tag, version } = parseReleaseTag(process.argv[2]);
const target = parseTarget(process.argv[3]);
const platform = process.platform === "win32" ? "windows" : process.platform;
assert.equal(target, `${platform}-${process.arch}`, "Smoke tests require the native target");
const binary = resolve("dist/release", artifactName(tag, target));
const cwd = await mkdtemp(join(tmpdir(), "capacities-release-"));
const env: Record<string, string> = {
  CAPACITIES_NO_KEYCHAIN: "1",
  CAPACITIES_API_URL: "http://127.0.0.1:9",
  RELEASE_VERSION: "99.99.99",
  npm_package_version: "99.99.99",
  CAPACITIES_CLI_VERSION: "99.99.99",
};
for (const key of ["PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR"]) {
  const value = process.env[key];
  if (value !== undefined) env[key] = value;
}

async function run(args: string[]): Promise<string> {
  const child = Bun.spawn([binary, ...args], {
    cwd,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 10_000,
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  assert.equal(code, 0, `${args.join(" ")}: ${stderr}`);
  assert.equal(stderr, "");
  return stdout;
}

try {
  await writeFile(join(cwd, "package.json"), JSON.stringify({ version: "99.99.99" }));
  assert.equal(await run(["--version"]), `${version}\n`);
  assert.equal(JSON.parse(await run(["version"])).version, version);
  const schema = await run(["schema"]);
  assert.equal(JSON.parse(schema).version, version);
  assert.equal(await run(["schema"]), schema);
} finally {
  await rm(cwd, { recursive: true, force: true });
}

// The test runner sanitizes credentials and uses only the fake server / disabled keychain.
const tests = Bun.spawn([process.execPath, "test", "test/e2e"], {
  env: { ...process.env, CAPACITIES_E2E_BINARY: binary, CAPACITIES_E2E_VERSION: version },
  stdin: "ignore",
  stdout: "inherit",
  stderr: "inherit",
});
process.exitCode = await tests.exited;
