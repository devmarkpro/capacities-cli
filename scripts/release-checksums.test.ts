import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checksumManifest, resolveReleaseDirectory } from "./release-checksums";

const tag = "v0.1.0-rc.1";
const names = [
  "capacities-v0.1.0-rc.1-darwin-arm64",
  "capacities-v0.1.0-rc.1-darwin-x64",
  "capacities-v0.1.0-rc.1-linux-arm64",
  "capacities-v0.1.0-rc.1-linux-x64",
  "capacities-v0.1.0-rc.1-windows-x64.exe",
];
// SHA-256 test vector for the literal bytes "abc".
const digest = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "capacities-checksums-"));
  for (const name of [...names].reverse()) await writeFile(join(directory, name), "abc");
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe("release checksums", () => {
  test("hashes the exact five files in filename order", async () => {
    expect(await checksumManifest(tag, directory)).toBe(
      names.map((name) => `${digest}  ${name}\n`).join(""),
    );
  });

  test("rejects a missing platform", async () => {
    await unlink(join(directory, names[0] ?? ""));
    await expect(checksumManifest(tag, directory)).rejects.toThrow("Expected exactly");
  });

  test("rejects an empty binary", async () => {
    await writeFile(join(directory, names[0] ?? ""), "");
    await expect(checksumManifest(tag, directory)).rejects.toThrow("Empty binary");
  });

  test("rejects unexpected files instead of attesting a partial or mixed release", async () => {
    await writeFile(join(directory, "capacities-v0.2.0-linux-x64"), "abc");
    await expect(checksumManifest(tag, directory)).rejects.toThrow("Expected exactly");
  });

  test("rejects release directories outside the working directory", () => {
    expect(resolveReleaseDirectory(undefined, directory)).toBe(join(directory, "dist", "release"));
    expect(resolveReleaseDirectory(".", directory)).toBe(directory);
    expect(() => resolveReleaseDirectory("../outside", directory)).toThrow(
      "Refusing release directory outside workspace",
    );
  });

  test("CLI writes and verifies a manifest, then rejects tampered bytes", async () => {
    const run = (args: string[], dirArg = ".") =>
      Bun.spawnSync(
        [process.execPath, join(import.meta.dir, "release-checksums.ts"), tag, dirArg, ...args],
        { cwd: directory, stdout: "pipe", stderr: "pipe" },
      );
    expect(run([]).exitCode).toBe(0);
    expect(await Bun.file(join(directory, "checksums.txt")).text()).toBe(
      names.map((name) => `${digest}  ${name}\n`).join(""),
    );
    expect(run(["--verify"]).exitCode).toBe(0);
    const traversal = run([], "../outside");
    expect(traversal.exitCode).not.toBe(0);
    expect(traversal.stderr.toString()).toContain("Refusing release directory outside workspace");
    await writeFile(join(directory, names[0] ?? ""), "tampered");
    const failed = run(["--verify"]);
    expect(failed.exitCode).not.toBe(0);
    expect(failed.stderr.toString()).toContain("Checksum mismatch");
    expect(failed.stdout.toString()).toBe("");
  });
});
