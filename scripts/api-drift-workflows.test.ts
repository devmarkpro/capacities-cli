import { describe, expect, test } from "bun:test";
import { z } from "zod";

const jobSchema = z.object({
  "timeout-minutes": z.number().positive(),
  permissions: z.object({ contents: z.literal("read") }).strict(),
  steps: z.array(
    z.object({
      uses: z.string().optional(),
      run: z.string().optional(),
      with: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
});
const workflowSchema = z.object({
  on: z.record(z.string(), z.unknown()),
  permissions: z.object({}).strict(),
  jobs: z.record(z.string(), jobSchema),
});

describe("API drift workflow security and integration", () => {
  test.each(["ci.yml", "api-drift.yml"])("%s has bounded, read-only, pinned jobs", async (file) => {
    const workflow = workflowSchema.parse(
      Bun.YAML.parse(
        await Bun.file(new URL(`../.github/workflows/${file}`, import.meta.url)).text(),
      ),
    );
    for (const job of Object.values(workflow.jobs)) {
      for (const step of job.steps) {
        if (!step.uses) continue;
        expect(step.uses).toMatch(/^[\w/-]+@[0-9a-f]{40}$/);
        if (step.uses.startsWith("actions/checkout@")) {
          expect(step.with?.["persist-credentials"]).toBe(false);
        }
      }
    }
    if (file === "ci.yml") {
      expect(
        workflow.jobs["repo-checks"]?.steps.some((step) => step.run === "bun run check:api-drift"),
      ).toBe(true);
    } else {
      expect(workflow.on).toMatchObject({
        schedule: [{ cron: "37 7 * * 1" }],
        workflow_dispatch: null,
      });
      expect(
        workflow.jobs["sdk-drift"]?.steps.some((step) => step.run === "bun run check:api-upstream"),
      ).toBe(true);
    }
  });
});
