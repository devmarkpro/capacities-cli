import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const workflow = Bun.YAML.parse(
  await Bun.file(resolve(import.meta.dir, "../.github/workflows/release.yml")).text(),
) as { jobs: { publish: { steps: { name?: string; run?: string }[] } } };
const publication = workflow.jobs.publish.steps.find(
  (step) => step.name === "Generate changelog and publish complete release",
)?.run;
if (publication === undefined) throw new Error("Missing publication step");

// Git for Windows includes Bash even when bash.exe on PATH points to WSL.
const bash =
  process.platform === "win32"
    ? resolve(
        Bun.spawnSync(["git", "--exec-path"]).stdout.toString().trim(),
        "../../../bin/bash.exe",
      )
    : "bash";

// Replace only the external GitHub boundary; execute the actual workflow shell unchanged.
const fakeGh = `gh() {
  printf '%s\\n' "$*" >> "$CALLS"
  case "$1 $2" in
    'release view')
      [[ "$SCENARIO" != 'lookup-error' ]] || return 42
      [[ "$SCENARIO" == existing-* ]];;
    'api --paginate')
      printf 'v0.0.1\\n'
      [[ "$SCENARIO" != 'lookup-error' ]] || return 42
      if [[ "$SCENARIO" == existing-* ]]; then printf '%s\\n' "$RELEASE_TAG"; fi;;
    'api --method')
      [[ "$SCENARIO" != 'notes-failed' ]] || return 1
      printf 'Generated changes\\n';;
    'release create') [[ "$SCENARIO" != 'create-failed' ]];;
    'release edit') return 0;;
    *) return 99;;
  esac
}
`;

test.each([
  "stable",
  "prerelease",
  "existing-draft",
  "existing-release",
  "lookup-error",
  "notes-failed",
  "create-failed",
])("publication shell handles %s without unintended GitHub writes", async (scenario) => {
  const directory = await mkdtemp(join(tmpdir(), "capacities-publication-"));
  try {
    const assets = join(directory, "dist/release");
    await mkdir(assets, { recursive: true });
    await writeFile(join(assets, "binary"), "fixture");
    const calls = join(directory, "calls.txt");
    const env = {
      ...process.env,
      GH_TOKEN: "",
      GITHUB_TOKEN: "",
      GH_REPO: "fixture/repository",
      GITHUB_SHA: "a".repeat(40),
      RELEASE_TAG: scenario === "prerelease" ? "v1.2.3-rc.1" : "v1.2.3",
      PRERELEASE: scenario === "prerelease" ? "true" : "false",
      SCENARIO: scenario,
      CALLS: calls.replaceAll("\\", "/"),
    };
    const child = Bun.spawn(
      [bash, "--noprofile", "--norc", "-euo", "pipefail", "-c", fakeGh + publication],
      {
        cwd: directory,
        env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout: 10_000,
      },
    );
    const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    const log = await readFile(calls, "utf8");
    if (scenario === "stable" || scenario === "prerelease") {
      expect(stderr).toBe("");
      expect(code).toBe(0);
      expect(log).toContain("--verify-tag --draft");
      expect(log).toContain("--notes-file dist/release/CHANGELOG.md");
      expect(log.includes("--prerelease")).toBe(scenario === "prerelease");
      expect(log).toContain(`--draft=false --latest=${scenario === "stable"}`);
      expect(await readFile(join(assets, "CHANGELOG.md"), "utf8")).toBe("Generated changes\n");
    } else {
      expect(code).not.toBe(0);
      expect(log).not.toContain("release edit");
      if (scenario !== "create-failed") expect(log).not.toContain("release create");
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
