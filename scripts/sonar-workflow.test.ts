import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

interface WorkflowStep {
  readonly name?: string;
  readonly if?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly with?: Record<string, unknown>;
  readonly env?: Record<string, unknown>;
  readonly "timeout-minutes"?: number;
}

interface WorkflowJob {
  readonly permissions: Record<string, string>;
  readonly "timeout-minutes": number;
  readonly steps: WorkflowStep[];
}

interface WorkflowDocument {
  readonly permissions: Record<string, string>;
  readonly jobs: Record<string, WorkflowJob>;
}

const REPO_ROOT = resolve(import.meta.dir, "..");

const EXPECTED_SONAR_TOKEN_REF = "$" + "{{ secrets.SONAR_TOKEN }}";

describe("Sonar workflow and configuration security guards", () => {
  test.each([".github/workflows/ci.yml", ".github/workflows/release.yml"])(
    "%s disables package lifecycle scripts during bun install",
    async (workflowPath) => {
      const workflow = Bun.YAML.parse(
        await Bun.file(resolve(REPO_ROOT, workflowPath)).text(),
      ) as WorkflowDocument;

      for (const job of Object.values(workflow.jobs)) {
        for (const step of job.steps) {
          if (step.run?.includes("bun install")) {
            expect(step.run).toContain("--frozen-lockfile");
            expect(step.run).toContain("--ignore-scripts");
          }
        }
      }
    },
  );

  test("ci.yml sonar job fetches full history, enforces LCOV coverage, and guards secret usage against forks", async () => {
    const ci = Bun.YAML.parse(
      await Bun.file(resolve(REPO_ROOT, ".github/workflows/ci.yml")).text(),
    ) as WorkflowDocument;

    const sonarJob = ci.jobs.sonar;
    expect(sonarJob).toBeDefined();
    expect(sonarJob?.permissions).toEqual({ contents: "read" });
    expect(sonarJob?.["timeout-minutes"]).toBeGreaterThan(0);

    const checkout = sonarJob?.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
    expect(checkout?.uses).toMatch(/^[\w/-]+@[0-9a-f]{40}$/);
    expect(checkout?.with?.["fetch-depth"]).toBe(0);
    expect(checkout?.with?.["persist-credentials"]).toBe(false);

    expect(sonarJob?.steps.some((step) => step.run === "bun run test:coverage")).toBe(true);
    expect(
      sonarJob?.steps.some(
        (step) =>
          step.run?.includes("test -s coverage/lcov.info") &&
          step.run?.includes("bun run check:coverage"),
      ),
    ).toBe(true);

    const scanStep = sonarJob?.steps.find((step) =>
      step.uses?.startsWith("SonarSource/sonarqube-scan-action@"),
    );
    expect(scanStep?.uses).toMatch(/^[\w/-]+@[0-9a-f]{40}$/);
    expect(scanStep?.if).toContain(
      "github.event.pull_request.head.repo.full_name == github.repository",
    );
    expect(scanStep?.if).toContain("github.event.pull_request.user.login != 'dependabot[bot]'");
    expect(scanStep?.env?.SONAR_TOKEN).toBe(EXPECTED_SONAR_TOKEN_REF);

    const gateStep = sonarJob?.steps.find((step) =>
      step.uses?.startsWith("SonarSource/sonarqube-quality-gate-action@"),
    );
    expect(gateStep?.uses).toMatch(/^[\w/-]+@[0-9a-f]{40}$/);
    expect(gateStep?.["timeout-minutes"]).toBeGreaterThan(0);
    expect(gateStep?.if).toContain(
      "github.event.pull_request.head.repo.full_name == github.repository",
    );
    expect(gateStep?.if).toContain("github.event.pull_request.user.login != 'dependabot[bot]'");
    expect(gateStep?.env?.SONAR_TOKEN).toBe(EXPECTED_SONAR_TOKEN_REF);

    const strictStep = sonarJob?.steps.find((step) =>
      step.run?.includes("scripts/check-sonar-gate.ts --sonar"),
    );
    expect(strictStep?.if).toContain(
      "github.event.pull_request.head.repo.full_name == github.repository",
    );
    expect(strictStep?.if).toContain("github.event.pull_request.user.login != 'dependabot[bot]'");
    expect(strictStep?.env?.SONAR_TOKEN).toBe(EXPECTED_SONAR_TOKEN_REF);
  });

  test("sonar-project.properties binds project keys, disjoint sources/tests, and LCOV report path", async () => {
    const props = await Bun.file(resolve(REPO_ROOT, "sonar-project.properties")).text();
    expect(props).toContain("sonar.organization=devmarkpro");
    expect(props).toContain("sonar.projectKey=devmarkpro_capacities-cli");
    expect(props).toContain(
      "sonar.exclusions=**/*.test.ts,**/node_modules/**,**/dist/**,**/coverage/**",
    );
    expect(props).toContain("sonar.javascript.lcov.reportPaths=coverage/lcov.info");
  });
});
