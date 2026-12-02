import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { z } from "zod";
import packageJson from "../package.json";
import {
  compareSurfaces,
  readBaseline,
  readInstalledSurface,
  type Surface,
} from "./check-api-drift";

const REGISTRY = "https://registry.npmjs.org/";
const versionSchema = z
  .string()
  .regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);

export async function resolveLatestVersion(registry = REGISTRY): Promise<string> {
  const response = await fetch(new URL("@capacities%2fapi/latest", registry), {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`npm registry returned HTTP ${response.status}`);
  let metadata: unknown;
  try {
    metadata = await response.json();
  } catch {
    throw new Error("Invalid registry JSON for @capacities/api");
  }
  const parsed = z
    .object({ name: z.literal("@capacities/api"), version: versionSchema })
    .safeParse(metadata);
  if (!parsed.success) throw new Error("Invalid @capacities/api registry metadata");
  return parsed.data.version;
}

export async function installCandidate(
  version: string,
  directory: string,
  registry = REGISTRY,
): Promise<void> {
  const cacheDirectory = join(directory, ".bun-cache");
  await Bun.write(
    join(directory, "package.json"),
    JSON.stringify({
      private: true,
      dependencies: { "@capacities/api": version, zod: packageJson.dependencies.zod },
    }),
  );
  await Bun.write(join(directory, ".npmrc"), `registry=${registry}\n`);
  await Bun.write(join(directory, "bunfig.toml"), `[install]\nregistry = "${registry}"\n`);
  const child = Bun.spawn(
    [
      process.execPath,
      "install",
      "--ignore-scripts",
      "--no-cache",
      "--cache-dir",
      cacheDirectory,
      "--registry",
      registry,
    ],
    {
      cwd: directory,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 120_000,
      // Bun can prioritize an inherited cache setting over the CLI cache directory.
      env: { ...process.env, BUN_INSTALL_CACHE_DIR: cacheDirectory },
    },
  );
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (exitCode !== 0)
    throw new Error(`Candidate SDK install failed (${exitCode}):\n${stdout}${stderr}`);
}

export async function runUpstreamCheck(options: {
  baseline: Surface;
  resolveVersion?: () => Promise<string>;
  install?: (version: string, directory: string) => Promise<void>;
}): Promise<{ drift: boolean; report: string }> {
  const version = versionSchema.parse(await (options.resolveVersion ?? resolveLatestVersion)());
  const directory = await mkdtemp(join(tmpdir(), "capacities-api-upstream-"));
  try {
    await (options.install ?? installCandidate)(version, directory);
    const candidate = await readInstalledSurface(join(directory, "node_modules/@capacities/api"));
    if (candidate.sdkVersion !== version) {
      throw new Error(
        `Candidate package identity mismatch: expected SDK ${version}, got ${candidate.sdkVersion}`,
      );
    }
    const issues = compareSurfaces(options.baseline, candidate);
    return {
      drift: issues.length > 0,
      report: [
        `@capacities/api ${options.baseline.sdkVersion} -> ${version}`,
        `PUBLIC_API_VERSION ${options.baseline.apiVersion} -> ${candidate.apiVersion}`,
        ...(issues.length
          ? issues.map((issue) => `- ${issue}`)
          : ["No endpoint, schema or runtime changes."]),
        issues.length
          ? "Review the SDK diff, update CLI routes and fixtures as needed, then refresh the baseline in a PR."
          : "Dependency upgrades still require a reviewed PR; no repository files were changed.",
      ].join("\n"),
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  let report: string;
  let failed = false;
  try {
    const result = await runUpstreamCheck({ baseline: await readBaseline() });
    report = result.report;
    process.exitCode = result.drift ? 1 : 0;
  } catch (error) {
    const excerpt = stripVTControlCharacters(
      error instanceof Error ? error.message : String(error),
    ).slice(-6000);
    report = `Upstream SDK check failed: ${excerpt}\nNo compatibility conclusion can be drawn. Fix the registry, installation or adapter error and rerun.`;
    failed = true;
    process.exitCode = 1;
  }
  if (failed) console.error(report);
  else console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(
      process.env.GITHUB_STEP_SUMMARY,
      `## Capacities SDK drift check\n\n\`\`\`text\n${report.replaceAll("```", "'''")}\n\`\`\`\n`,
    );
  }
}
