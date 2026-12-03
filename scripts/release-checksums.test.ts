import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { checksumManifest, resolveReleaseDirectory } from "./release-checksums";

const dirLinkType = process.platform === "win32" ? "junction" : "dir";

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

  test("confines release directories to the canonical working directory", async () => {
    const canonicalDirectory = realpathSync(directory);
    const releaseDir = join(directory, "dist", "release");
    await mkdir(releaseDir, { recursive: true });
    expect(resolveReleaseDirectory(undefined, directory)).toBe(
      join(canonicalDirectory, "dist", "release"),
    );
    expect(resolveReleaseDirectory(".", directory)).toBe(canonicalDirectory);
    expect(() => resolveReleaseDirectory("../outside", directory)).toThrow(
      "Refusing release directory outside workspace",
    );

    const outsideDir = await mkdtemp(join(tmpdir(), "capacities-outside-"));
    const siblingDir = `${directory}-outside`;
    await mkdir(siblingDir);
    try {
      expect(() => resolveReleaseDirectory(relative(directory, outsideDir), directory)).toThrow(
        "Refusing release directory outside workspace",
      );
      expect(() => resolveReleaseDirectory(outsideDir, directory)).toThrow(
        "Refusing release directory outside workspace",
      );
      expect(() => resolveReleaseDirectory(join("..", basename(siblingDir)), directory)).toThrow(
        "Refusing release directory outside workspace",
      );
      expect(() => resolveReleaseDirectory(siblingDir, directory)).toThrow(
        "Refusing release directory outside workspace",
      );

      await symlink(outsideDir, join(directory, "escape-link"), dirLinkType);
      expect(() => resolveReleaseDirectory("escape-link", directory)).toThrow(
        "Refusing release directory outside workspace",
      );

      await symlink(siblingDir, join(directory, "sibling-link"), dirLinkType);
      expect(() => resolveReleaseDirectory("sibling-link", directory)).toThrow(
        "Refusing release directory outside workspace",
      );

      const defaultEscapeBase = await mkdtemp(join(tmpdir(), "capacities-default-escape-"));
      try {
        await mkdir(join(defaultEscapeBase, "dist"));
        await symlink(outsideDir, join(defaultEscapeBase, "dist", "release"), dirLinkType);
        expect(() => resolveReleaseDirectory(undefined, defaultEscapeBase)).toThrow(
          "Refusing release directory outside workspace: dist/release",
        );
      } finally {
        await rm(defaultEscapeBase, { recursive: true, force: true });
      }

      await symlink(releaseDir, join(directory, "latest-link"), dirLinkType);
      expect(resolveReleaseDirectory("latest-link", directory)).toBe(
        join(canonicalDirectory, "dist", "release"),
      );
    } finally {
      await rm(outsideDir, { recursive: true, force: true });
      await rm(siblingDir, { recursive: true, force: true });
    }

    expect(() => resolveReleaseDirectory("dist/missing", directory)).toThrow(/ENOENT/);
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
    expect(traversal.stdout.toString()).toBe("");
    expect(traversal.stderr.toString()).toContain("Refusing release directory outside workspace");

    await writeFile(join(directory, names[0] ?? ""), "tampered");
    const failed = run(["--verify"]);
    expect(failed.exitCode).not.toBe(0);
    expect(failed.stderr.toString()).toContain("Checksum mismatch");
    expect(failed.stdout.toString()).toBe("");

    const outsideDir = await mkdtemp(join(tmpdir(), "capacities-outside-cli-"));
    try {
      for (const name of names) {
        await writeFile(join(outsideDir, name), "abc");
      }
      await symlink(outsideDir, join(directory, "escape-link"), dirLinkType);

      const escapedWrite = run([], "escape-link");
      expect(escapedWrite.exitCode).not.toBe(0);
      expect(escapedWrite.stdout.toString()).toBe("");
      expect(escapedWrite.stderr.toString()).toContain(
        "Refusing release directory outside workspace",
      );
      expect(await Bun.file(join(outsideDir, "checksums.txt")).exists()).toBe(false);

      const escapedVerify = run(["--verify"], "escape-link");
      expect(escapedVerify.exitCode).not.toBe(0);
      expect(escapedVerify.stdout.toString()).toBe("");
      expect(escapedVerify.stderr.toString()).toContain(
        "Refusing release directory outside workspace",
      );
    } finally {
      await rm(outsideDir, { recursive: true, force: true });
    }
  });
});
