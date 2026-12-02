import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import packageJson from "../package.json";
import { CLI_VERSION } from "./version";

test("source execution uses the development package version", () => {
  expect(CLI_VERSION).toBe(packageJson.version);
});

test("bundles embed a release version without changing the source package", async () => {
  const result = await Bun.build({
    entrypoints: [`${import.meta.dir}/version.ts`],
    target: "bun",
    define: { __CAPACITIES_CLI_VERSION__: JSON.stringify("0.1.0-rc.1+build.7") },
  });
  expect(result.success).toBe(true);
  const source = await result.outputs[0]?.text();
  expect(source).toBeString();

  // Evaluate the compiled bundle in a subprocess so Bun's test coverage does not emit a
  // synthetic `data:` URL record into lcov.info.
  const tempDir = await mkdtemp(join(tmpdir(), "capacities-version-bundle-"));
  try {
    const bundlePath = join(tempDir, "version.mjs");
    await writeFile(bundlePath, source ?? "", "utf8");
    const proc = Bun.spawnSync(
      [
        process.execPath,
        "-e",
        "import { CLI_VERSION, SDK_VERSION } from './version.mjs'; console.log(JSON.stringify({ CLI_VERSION, SDK_VERSION }));",
      ],
      { cwd: tempDir, stdout: "pipe", stderr: "pipe" },
    );
    expect(proc.exitCode).toBe(0);
    expect(proc.stderr.toString()).toBe("");
    const bundled = JSON.parse(proc.stdout.toString()) as {
      CLI_VERSION: string;
      SDK_VERSION: string;
    };
    expect(bundled.CLI_VERSION).toBe("0.1.0-rc.1+build.7");
    expect(bundled.SDK_VERSION).toBe(packageJson.dependencies["@capacities/api"]);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
