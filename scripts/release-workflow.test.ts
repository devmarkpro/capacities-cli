import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

interface Job {
  permissions: Record<string, string>;
  "timeout-minutes": number;
  concurrency?: { group: string; "cancel-in-progress": boolean; queue?: string };
  environment?: string;
  needs?: string[];
  if?: string;
  strategy?: { matrix: { include?: { target: string; os: string }[]; os?: string[] } };
  env?: Record<string, string>;
  steps: {
    uses?: string;
    with?: Record<string, unknown>;
    run?: string;
    env?: Record<string, string>;
  }[];
}

const workflowText = await Bun.file(
  resolve(import.meta.dir, "../.github/workflows/release.yml"),
).text();
const workflow = Bun.YAML.parse(workflowText) as {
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

    const expectedPermissions: Record<string, Record<string, string>> = {
      validate: { contents: "read" },
      build: { contents: "read" },
      collect: { contents: "read" },
      attest: { contents: "read", "id-token": "write", attestations: "write" },
      publish: { contents: "write" },
      "stage-npm": { contents: "read" },
      "smoke-npm": { contents: "read" },
      "publish-npm": { contents: "read", "id-token": "write" },
    };

    expect(Object.keys(workflow.jobs).sort()).toEqual(Object.keys(expectedPermissions).sort());

    for (const [name, job] of Object.entries(workflow.jobs)) {
      expect(job["timeout-minutes"]).toBeGreaterThan(0);
      const expected = expectedPermissions[name];
      expect(expected).toBeDefined();
      if (expected !== undefined) {
        expect(job.permissions).toEqual(expected);
      }
      if (name === "attest" || name === "publish" || name === "publish-npm") {
        expect(job.if).toBe("github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')");
      } else {
        expect(job.if).toBeUndefined();
      }
      for (const step of job.steps) {
        if (step.uses === undefined) continue;
        expect(step.uses).toMatch(/^[\w-]+\/[\w-]+@[a-f0-9]{40}$/);
        if (step.uses.startsWith("actions/checkout@")) {
          expect(step.with?.["persist-credentials"]).toBe(false);
        }
        if (step.uses.startsWith("actions/setup-node@")) {
          expect(step.with?.["package-manager-cache"]).toBe(false);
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

  test("stages and smoke-tests npm tarballs on three OSes and restricts npm publish to OIDC environment", () => {
    expect(workflow.jobs["stage-npm"]?.needs).toEqual(["validate", "collect"]);
    expect(workflow.jobs["smoke-npm"]?.needs).toEqual(["validate", "stage-npm"]);
    expect(workflow.jobs["smoke-npm"]?.strategy?.matrix.os).toEqual([
      "ubuntu-24.04",
      "macos-15",
      "windows-2025",
    ]);

    const publishNpm = workflow.jobs["publish-npm"];
    expect(publishNpm?.environment).toBe("npm");
    expect(publishNpm?.concurrency).toEqual({
      group: "npm-publish",
      "cancel-in-progress": false,
      queue: "max",
    });
    expect(publishNpm?.needs).toEqual(["validate", "publish", "stage-npm", "smoke-npm"]);
    expect(publishNpm?.env?.NPM_DIST_TAG).toMatch(
      /^\$\{\{\s*needs\.validate\.outputs\.npm_dist_tag\s*\}\}$/,
    );

    // Never use static npm tokens in the workflow.
    expect(workflowText).not.toContain("NODE_AUTH_TOKEN");
    expect(workflowText).not.toContain("NPM_TOKEN");
  });
});
