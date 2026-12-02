import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

interface Job {
  permissions: Record<string, string>;
  "timeout-minutes": number;
  needs?: string[];
  if?: string;
  strategy?: { matrix: { include: { target: string; os: string }[] } };
  steps: { uses?: string; with?: Record<string, unknown>; run?: string }[];
}

const workflow = Bun.YAML.parse(
  await Bun.file(resolve(import.meta.dir, "../.github/workflows/release.yml")).text(),
) as {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  jobs: Record<string, Job>;
};

describe("release workflow security boundaries", () => {
  test("defaults to no privileges and confines writes to tag-only attestation and publication", () => {
    expect(workflow.permissions).toEqual({});
    expect(workflow.on).toHaveProperty("pull_request");
    expect(workflow.on).toHaveProperty("workflow_dispatch");
    expect(workflow.on.push).toEqual({ tags: ["v*.*.*"] });
    for (const [name, job] of Object.entries(workflow.jobs)) {
      expect(job["timeout-minutes"]).toBeGreaterThan(0);
      const permissions =
        name === "attest"
          ? { contents: "read", "id-token": "write", attestations: "write" }
          : { contents: name === "publish" ? "write" : "read" };
      expect(job.permissions).toEqual(permissions);
      if (name === "attest" || name === "publish") {
        expect(job.if).toBe("github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')");
      }
      for (const step of job.steps) {
        if (step.uses === undefined) continue;
        expect(step.uses).toMatch(/^[\w-]+\/[\w-]+@[a-f0-9]{40}$/);
        if (step.uses.startsWith("actions/checkout@")) {
          expect(step.with?.["persist-credentials"]).toBe(false);
        }
      }
    }
  });

  test("requires the complete native matrix before checksums and provenance before publish", () => {
    expect(workflow.jobs.build?.strategy?.matrix.include).toEqual([
      { target: "darwin-arm64", os: "macos-15" },
      { target: "darwin-x64", os: "macos-15-intel" },
      { target: "linux-x64", os: "ubuntu-24.04" },
      { target: "linux-arm64", os: "ubuntu-24.04-arm" },
      { target: "windows-x64", os: "windows-2025" },
    ]);
    expect(workflow.jobs.build?.needs).toContain("validate");
    expect(workflow.jobs.collect?.needs).toContain("build");
    expect(workflow.jobs.attest?.needs).toContain("collect");
    expect(workflow.jobs.publish?.needs).toContain("attest");
    expect(workflow.jobs.publish?.needs).toContain("collect");
  });
});
