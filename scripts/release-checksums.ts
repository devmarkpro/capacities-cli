import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { artifactName, parseReleaseTag, TARGETS } from "./release";

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function resolveReleaseDirectory(
  rawDirectory: string | undefined,
  baseDirectory = process.cwd(),
): string {
  const safeBase = resolve(baseDirectory);
  const target = resolve(safeBase, rawDirectory ?? "dist/release");
  const safePrefix = safeBase.endsWith(sep) ? safeBase : `${safeBase}${sep}`;
  assert(
    target === safeBase || target.startsWith(safePrefix),
    `Refusing release directory outside workspace: ${rawDirectory}`,
  );
  return target;
}

export async function checksumManifest(tag: string, directory: string): Promise<string> {
  const expected = TARGETS.map((target) => artifactName(tag, target)).sort(compareCodeUnits);
  const entries = await readdir(directory, { withFileTypes: true });
  assert(
    entries.every((entry) => entry.isFile()),
    "Release entries must be regular files",
  );
  const actual = entries
    .map((entry) => entry.name)
    .filter((name) => name !== "checksums.txt")
    .sort(compareCodeUnits);
  assert.deepEqual(actual, expected, "Expected exactly the five release binaries");

  const lines: string[] = [];
  for (const name of expected) {
    const path = join(directory, name);
    assert((await stat(path)).size > 0, `Empty binary: ${name}`);
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    lines.push(`${hash.digest("hex")}  ${name}\n`);
  }
  return lines.join("");
}

if (import.meta.main) {
  const { tag } = parseReleaseTag(process.argv[2]);
  const directory = resolveReleaseDirectory(process.argv[3]);
  const mode = process.argv[4];
  assert(mode === undefined || mode === "--verify", "Expected --verify or no mode");
  const manifest = await checksumManifest(tag, directory);
  const path = join(directory, "checksums.txt");
  if (mode === "--verify") {
    assert.equal(await readFile(path, "utf8"), manifest, "Checksum mismatch");
  } else {
    await writeFile(path, manifest);
  }
}
