import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { z } from "zod";

const REPO_ROOT = resolve(import.meta.dir, "..");
const EXPECTED_GITHUB_TOKEN_REF = "$" + "{{ secrets.GITHUB_TOKEN }}";

const prTitleWorkflowSchema = z.object({
  name: z.literal("PR Title"),
  on: z
    .object({
      pull_request: z
        .object({
          types: z.array(z.string()),
        })
        .strict(),
    })
    .strict(),
  permissions: z.object({}).strict(),
  concurrency: z
    .object({
      group: z.string().min(1),
      "cancel-in-progress": z.literal(true),
    })
    .strict(),
  jobs: z
    .object({
      "pr-title": z
        .object({
          name: z.literal("Conventional Commits"),
          permissions: z.object({ "pull-requests": z.literal("read") }).strict(),
          "runs-on": z.literal("ubuntu-latest"),
          "timeout-minutes": z.number().positive(),
          steps: z
            .array(
              z
                .object({
                  name: z.string().min(1),
                  uses: z.string().regex(/^[\w-]+\/[\w-]+@[0-9a-f]{40}$/),
                  env: z
                    .object({
                      GITHUB_TOKEN: z.literal(EXPECTED_GITHUB_TOKEN_REF),
                    })
                    .strict(),
                })
                .strict(),
            )
            .length(1),
        })
        .strict(),
    })
    .strict(),
});

describe("PR Title workflow security and trigger configuration", () => {
  test("pr-title.yml uses pull_request with read-only metadata permissions and SHA-pinned action", async () => {
    const raw = Bun.YAML.parse(
      await Bun.file(resolve(REPO_ROOT, ".github/workflows/pr-title.yml")).text(),
    );

    const workflow = prTitleWorkflowSchema.parse(raw);

    expect(workflow.on.pull_request.types).toEqual(["opened", "edited", "synchronize", "reopened"]);

    const [step] = workflow.jobs["pr-title"].steps;
    expect(step?.uses).toMatch(/^amannn\/action-semantic-pull-request@[0-9a-f]{40}$/);
  });
});
