import { describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  createNpmRunner,
  lookupDistTagVersion,
  lookupPublishedIntegrity,
  type NpmCommandRunner,
  publishNpmPackages,
  validatePublishOrder,
} from "./publish-npm";
import { artifactName, NPM_META_PACKAGE, NPM_REGISTRY_URL, TARGETS } from "./release";
import { stageNpmPackages, type TarballManifest } from "./stage-npm";

const REPO_ROOT = resolve(import.meta.dir, "..");

async function createStagedTarballs(tag: string) {
  const work = await mkdtemp(join(tmpdir(), "capacities-publish-npm-"));
  const releaseDir = join(work, "release");
  const stageDir = join(work, "npm");
  const tarballDir = join(work, "tarballs");
  await mkdir(releaseDir, { recursive: true });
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
  return { work, tarballDir, manifest };
}

describe("npm trusted publishing script", () => {
  test.each([
    ["v0.1.0", "latest"],
    ["v0.1.0-rc.1", "next"],
  ] as const)(
    "publishes five platform packages first then meta with --tag %s",
    async (tag, expectedTag) => {
      const fixture = await createStagedTarballs(tag);
      try {
        const calls: string[][] = [];
        const runner: NpmCommandRunner = async (args) => {
          calls.push(args);
          if (args[0] === "view" || args[0] === "dist-tag") {
            return {
              stdout: JSON.stringify({ error: { code: "E404", summary: "Not found" } }),
              stderr: "npm error code E404\n",
              exitCode: 1,
            };
          }
          return { stdout: "", stderr: "", exitCode: 0 };
        };
        const logs: string[] = [];
        const outcomes = await publishNpmPackages({
          tag,
          tarballDir: fixture.tarballDir,
          runner,
          logger: (line) => logs.push(line),
        });

        expect(outcomes).toHaveLength(6);
        expect(outcomes.every((o) => o.action === "published" && o.distTag === expectedTag)).toBe(
          true,
        );
        expect(outcomes[5]?.name).toBe(NPM_META_PACKAGE);

        const publishCalls = calls.filter((c) => c[0] === "publish");
        expect(publishCalls).toHaveLength(6);
        for (const [index, call] of publishCalls.entries()) {
          expect(call).toContain("--access");
          expect(call).toContain("public");
          expect(call).toContain("--provenance");
          expect(call).toContain("--tag");
          expect(call).toContain(expectedTag);
          expect(call).toContain("--registry");
          expect(call).toContain(NPM_REGISTRY_URL);
          const expectedFilename = fixture.manifest.packages[index]?.filename ?? "";
          expect(call[1]?.endsWith(expectedFilename)).toBe(true);
        }
        expect(logs).toHaveLength(6);
      } finally {
        await rm(fixture.work, { recursive: true, force: true });
      }
    },
    60_000,
  );

  test("skips already-published packages when dist.integrity matches and publishes remaining", async () => {
    const fixture = await createStagedTarballs("v0.2.0-rc.1");
    try {
      const alreadyPublished = new Map(
        fixture.manifest.packages.slice(0, 2).map((entry) => [entry.name, entry.integrity]),
      );
      const publishedTarballs: string[] = [];
      const runner: NpmCommandRunner = async (args) => {
        if (args[0] === "view") {
          const spec = args[1] ?? "";
          const name = spec.slice(0, spec.lastIndexOf("@"));
          const integrity = alreadyPublished.get(name);
          if (integrity) {
            return { stdout: JSON.stringify(integrity), stderr: "", exitCode: 0 };
          }
          return {
            stdout: JSON.stringify({ error: { code: "E404" } }),
            stderr: "npm error code E404\n",
            exitCode: 1,
          };
        }
        if (args[0] === "dist-tag") {
          return {
            stdout: "",
            stderr: "npm error code E404\n",
            exitCode: 1,
          };
        }
        publishedTarballs.push(args[1] ?? "");
        return { stdout: "", stderr: "", exitCode: 0 };
      };

      const outcomes = await publishNpmPackages({
        tag: "v0.2.0-rc.1",
        tarballDir: fixture.tarballDir,
        runner,
        logger: () => {},
      });

      expect(outcomes.slice(0, 2).every((o) => o.action === "skipped")).toBe(true);
      expect(outcomes.slice(2).every((o) => o.action === "published")).toBe(true);
      expect(publishedTarballs).toHaveLength(4);
    } finally {
      await rm(fixture.work, { recursive: true, force: true });
    }
  }, 60_000);

  test("fails hard on conflicting published dist.integrity without overwriting or publishing meta", async () => {
    const fixture = await createStagedTarballs("v0.2.0");
    try {
      const publishCalls: string[][] = [];
      const runner: NpmCommandRunner = async (args) => {
        if (args[0] === "view") {
          return {
            stdout: JSON.stringify("sha512-differentIntegrityValue=="),
            stderr: "",
            exitCode: 0,
          };
        }
        publishCalls.push(args);
        return { stdout: "", stderr: "", exitCode: 0 };
      };

      await expect(
        publishNpmPackages({
          tag: "v0.2.0",
          tarballDir: fixture.tarballDir,
          runner,
          logger: () => {},
        }),
      ).rejects.toThrow("Refusing to overwrite");
      expect(publishCalls).toHaveLength(0);
    } finally {
      await rm(fixture.work, { recursive: true, force: true });
    }
  }, 60_000);

  test("fails hard on non-404 registry lookup error or publish error", async () => {
    const fixture = await createStagedTarballs("v0.2.0");
    try {
      const lookupFailRunner: NpmCommandRunner = async () => ({
        stdout: JSON.stringify({ error: { code: "E500", summary: "Registry down" } }),
        stderr: "npm error code E500\n",
        exitCode: 1,
      });
      await expect(
        publishNpmPackages({
          tag: "v0.2.0",
          tarballDir: fixture.tarballDir,
          runner: lookupFailRunner,
          logger: () => {},
        }),
      ).rejects.toThrow("Failed to query");

      const publishFailRunner: NpmCommandRunner = async (args) => {
        if (args[0] === "view" || args[0] === "dist-tag") {
          return { stdout: "", stderr: "npm error code E404\n", exitCode: 1 };
        }
        return { stdout: "", stderr: "E403 Forbidden", exitCode: 1 };
      };
      await expect(
        publishNpmPackages({
          tag: "v0.2.0",
          tarballDir: fixture.tarballDir,
          runner: publishFailRunner,
          logger: () => {},
        }),
      ).rejects.toThrow("npm publish failed");
    } finally {
      await rm(fixture.work, { recursive: true, force: true });
    }
  }, 60_000);

  test("rejects tampered tarball or misordered manifest before contacting npm", async () => {
    const fixture = await createStagedTarballs("v0.2.0");
    try {
      const badOrder: TarballManifest = {
        ...fixture.manifest,
        packages: [...fixture.manifest.packages].reverse(),
      };
      expect(() => validatePublishOrder(badOrder, "v0.2.0")).toThrow("must be published last");
      expect(() => validatePublishOrder(fixture.manifest, "v0.2.0", "next")).toThrow(
        "NPM_DIST_TAG mismatch",
      );
      expect(() => validatePublishOrder(fixture.manifest, "v0.2.0", "latest")).not.toThrow();

      // Reject path-traversal tarball filenames in tarballs.json.
      const badFilename: TarballManifest = {
        ...fixture.manifest,
        packages: fixture.manifest.packages.map((entry, idx) =>
          idx === 0 ? { ...entry, filename: "../escape.tgz" } : entry,
        ),
      };
      expect(() => validatePublishOrder(badFilename, "v0.2.0")).toThrow("Invalid tarball filename");

      // Tamper with first tarball and ensure runner is never invoked.
      const firstFile = fixture.manifest.packages[0]?.filename ?? "";
      await writeFile(join(fixture.tarballDir, firstFile), "tampered");
      let called = false;
      const runner: NpmCommandRunner = async () => {
        called = true;
        return { stdout: "", stderr: "", exitCode: 0 };
      };
      await expect(
        publishNpmPackages({
          tag: "v0.2.0",
          tarballDir: fixture.tarballDir,
          runner,
          logger: () => {},
        }),
      ).rejects.toThrow("integrity mismatch");
      expect(called).toBe(false);
    } finally {
      await rm(fixture.work, { recursive: true, force: true });
    }
  }, 60_000);

  test("lookupPublishedIntegrity handles empty stdout and real fake-npm subprocess execution", async () => {
    const emptyRunner: NpmCommandRunner = async () => ({ stdout: "", stderr: "", exitCode: 0 });
    expect(
      await lookupPublishedIntegrity("@devmarkpro/capacities-cli", "0.1.0", emptyRunner, "."),
    ).toEqual({
      kind: "not_found",
    });

    if (process.platform === "win32") return;

    const fixture = await createStagedTarballs("v0.4.0");
    try {
      const logFile = join(fixture.work, "fake-npm.log");
      const fakeNpm = join(fixture.work, "fake-npm");
      await writeFile(
        fakeNpm,
        `#!/usr/bin/env bash
printf '%s\\n' "$*" >> ${JSON.stringify(logFile)}
if [[ "$1" == "view" || "$1" == "dist-tag" ]]; then
  echo '{"error":{"code":"E404"}}'
  exit 1
fi
exit 0
`,
      );
      await chmod(fakeNpm, 0o755);

      const outcomes = await publishNpmPackages({
        tag: "v0.4.0",
        tarballDir: fixture.tarballDir,
        runner: createNpmRunner(fakeNpm),
        logger: () => {},
      });
      expect(outcomes).toHaveLength(6);
      const calls = (await readFile(logFile, "utf8")).trim().split("\n");
      expect(calls).toHaveLength(18); // 6 dist.integrity + 6 dist-tags.latest + 6 publish
      expect(calls[17]).toContain("capacities-cli-0.4.0.tgz");
      expect(calls[17]).toContain("--provenance");
      expect(calls[17]).toContain("--tag latest");
    } finally {
      await rm(fixture.work, { recursive: true, force: true });
    }
  }, 60_000);

  test("refuses to move latest dist-tag backward when a newer stable version is already published", async () => {
    const fixture = await createStagedTarballs("v0.1.0");
    try {
      const publishCalls: string[][] = [];
      const runner: NpmCommandRunner = async (args) => {
        if (args[0] === "view" && args[2] === "dist.integrity") {
          return {
            stdout: JSON.stringify({ error: { code: "E404" } }),
            stderr: "npm error code E404\n",
            exitCode: 1,
          };
        }
        if (args[0] === "dist-tag" && args[1] === "ls") {
          return { stdout: "latest: 0.2.0\n", stderr: "", exitCode: 0 };
        }
        publishCalls.push(args);
        return { stdout: "", stderr: "", exitCode: 0 };
      };

      await expect(
        publishNpmPackages({
          tag: "v0.1.0",
          tarballDir: fixture.tarballDir,
          runner,
          logger: () => {},
        }),
      ).rejects.toThrow("Refusing to move latest dist-tag backward");
      expect(publishCalls).toHaveLength(0);

      // Missing requested tag returns null, next is read independently when latest is absent, and non-404 fails clearly.
      expect(
        await lookupDistTagVersion(
          NPM_META_PACKAGE,
          "latest",
          async () => ({ stdout: "next: 0.1.0-rc.2\n", stderr: "", exitCode: 0 }),
          ".",
        ),
      ).toBeNull();
      expect(
        await lookupDistTagVersion(
          NPM_META_PACKAGE,
          "next",
          async () => ({ stdout: "next: 0.1.0-rc.2\n", stderr: "", exitCode: 0 }),
          ".",
        ),
      ).toBe("0.1.0-rc.2");
      await expect(
        lookupDistTagVersion(
          NPM_META_PACKAGE,
          "latest",
          async () => ({ stdout: "", stderr: "E500", exitCode: 1 }),
          ".",
        ),
      ).rejects.toThrow("Failed to query dist-tags");
    } finally {
      await rm(fixture.work, { recursive: true, force: true });
    }
  }, 60_000);

  test("refuses to move next dist-tag backward when next exists and latest is absent", async () => {
    const fixture = await createStagedTarballs("v0.1.0-rc.1");
    try {
      const publishCalls: string[][] = [];
      const runner: NpmCommandRunner = async (args) => {
        if (args[0] === "view" && args[2] === "dist.integrity") {
          return {
            stdout: JSON.stringify({ error: { code: "E404" } }),
            stderr: "npm error code E404\n",
            exitCode: 1,
          };
        }
        if (args[0] === "dist-tag" && args[1] === "ls") {
          // Only `next` exists in the dist-tag map (`latest` is absent).
          return { stdout: "next: 0.1.0-rc.2\n", stderr: "", exitCode: 0 };
        }
        publishCalls.push(args);
        return { stdout: "", stderr: "", exitCode: 0 };
      };

      await expect(
        publishNpmPackages({
          tag: "v0.1.0-rc.1",
          tarballDir: fixture.tarballDir,
          runner,
          logger: () => {},
        }),
      ).rejects.toThrow("Refusing to move next dist-tag backward");
      expect(publishCalls).toHaveLength(0);
    } finally {
      await rm(fixture.work, { recursive: true, force: true });
    }
  }, 60_000);
});
