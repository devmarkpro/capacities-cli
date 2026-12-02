import { resolve } from "node:path";
import { z } from "zod";

export const DEFAULT_MIN_COVERAGE = 90;

export interface LcovCoverageSummary {
  readonly coveredLines: number;
  readonly totalLines: number;
  readonly percent: number;
  readonly files: number;
}

export interface ReportTaskMetadata {
  readonly serverUrl: string;
  readonly projectKey: string;
}

export interface SonarScope {
  readonly pullRequest?: string;
  readonly branch?: string;
}

export interface SonarMeasure {
  readonly metric: string;
  readonly value?: string | undefined;
  readonly period?: { readonly value?: string | undefined } | undefined;
  readonly periods?: readonly { readonly value?: string | undefined }[] | undefined;
}

const sonarMeasureSchema = z.object({
  metric: z.string(),
  value: z.string().optional(),
  period: z.object({ value: z.string().optional() }).optional(),
  periods: z.array(z.object({ value: z.string().optional() })).optional(),
});

const sonarMeasuresResponseSchema = z.object({
  component: z.object({
    key: z.string().optional(),
    measures: z.array(sonarMeasureSchema),
  }),
});

export function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end--;
  }
  return value.slice(0, end);
}

function normalizeLcovSourcePath(rawPath: string, cwd: string): string {
  const normalized = rawPath.trim().replaceAll("\\", "/");
  const normalizedCwd = stripTrailingSlashes(cwd.replaceAll("\\", "/"));
  let relative = normalized;
  if (normalizedCwd !== "" && normalized.startsWith(`${normalizedCwd}/`)) {
    relative = normalized.slice(normalizedCwd.length + 1);
  }
  while (relative.startsWith("./")) {
    relative = relative.slice(2);
  }
  return relative;
}

const COVERAGE_EXCLUSIONS = new Set([
  "src/bin.ts",
  "scripts/build-release.ts",
  "scripts/smoke-release.ts",
  "scripts/check-openspec.ts",
]);

export function isMeasuredSourceFile(relativePath: string): boolean {
  return (
    (relativePath.startsWith("src/") || relativePath.startsWith("scripts/")) &&
    !relativePath.endsWith(".test.ts") &&
    !COVERAGE_EXCLUSIONS.has(relativePath)
  );
}

function parseDaHitCount(line: string): number | undefined {
  if (!line.startsWith("DA:")) {
    return undefined;
  }
  const commaIndex = line.indexOf(",", 3);
  if (commaIndex === -1) {
    return undefined;
  }
  const checksumIndex = line.indexOf(",", commaIndex + 1);
  const rawHits =
    checksumIndex === -1 ? line.slice(commaIndex + 1) : line.slice(commaIndex + 1, checksumIndex);
  const trimmed = rawHits.trim();
  if (trimmed === "") {
    return undefined;
  }
  const hits = Number(trimmed);
  return Number.isFinite(hits) ? hits : undefined;
}

export function parseLcovLineCoverage(
  lcovText: string,
  options?: {
    readonly cwd?: string;
    readonly includeFile?: (relativePath: string) => boolean;
  },
): LcovCoverageSummary {
  const cwd = options?.cwd ?? process.cwd();
  const includeFile = options?.includeFile ?? isMeasuredSourceFile;
  let coveredLines = 0;
  let totalLines = 0;
  let files = 0;
  let currentIncluded = false;

  for (const rawLine of lcovText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("SF:")) {
      const relativePath = normalizeLcovSourcePath(line.slice(3), cwd);
      currentIncluded = includeFile(relativePath);
      if (currentIncluded) files++;
      continue;
    }
    if (line === "end_of_record") {
      currentIncluded = false;
      continue;
    }
    if (!currentIncluded) continue;
    const hits = parseDaHitCount(line);
    if (hits === undefined) continue;
    totalLines++;
    if (hits > 0) coveredLines++;
  }

  const percent = totalLines === 0 ? 0 : (coveredLines / totalLines) * 100;
  return { coveredLines, totalLines, percent, files };
}

function formatPercentFloor(value: number): string {
  return (Math.floor(value * 100) / 100).toFixed(2);
}

export function assertMinimumLineCoverage(
  summary: LcovCoverageSummary,
  minPercent = DEFAULT_MIN_COVERAGE,
): void {
  if (summary.totalLines === 0) {
    throw new Error("No instrumented source lines found in coverage/lcov.info.");
  }
  if (summary.percent < minPercent) {
    throw new Error(
      `Line coverage ${formatPercentFloor(summary.percent)}% (${summary.coveredLines}/${summary.totalLines} across ${summary.files} files) is below required ${minPercent}%.`,
    );
  }
}

export function parseReportTaskMetadata(content: string): ReportTaskMetadata {
  const values = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) {
      continue;
    }
    const separator = line.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    values.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
  }

  const rawServerUrl = values.get("serverUrl") ?? "";
  const projectKey = values.get("projectKey") ?? "";
  if (rawServerUrl === "" || projectKey === "") {
    throw new Error("Sonar report-task.txt is missing serverUrl or projectKey.");
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawServerUrl);
  } catch {
    throw new Error(`Invalid Sonar serverUrl "${rawServerUrl}".`);
  }
  if (parsedUrl.protocol !== "https:" || parsedUrl.username !== "" || parsedUrl.password !== "") {
    throw new Error(`Refusing non-HTTPS or credential-bearing Sonar serverUrl "${rawServerUrl}".`);
  }

  return {
    serverUrl: stripTrailingSlashes(parsedUrl.toString()),
    projectKey,
  };
}

export function resolveSonarScope(env: Readonly<Record<string, string | undefined>>): SonarScope {
  const ref = env.GITHUB_REF?.trim() ?? "";
  if (env.GITHUB_EVENT_NAME === "pull_request" || ref.startsWith("refs/pull/")) {
    const parts = ref.split("/");
    const prNumber = parts[0] === "refs" && parts[1] === "pull" ? parts[2] : undefined;
    if (prNumber === undefined || !/^\d+$/.test(prNumber)) {
      throw new Error(`Unable to extract pull request number from GITHUB_REF "${ref}".`);
    }
    return { pullRequest: prNumber };
  }

  const branch = env.GITHUB_REF_NAME?.trim();
  if (branch !== undefined && branch !== "") {
    return { branch };
  }
  return {};
}

export function extractMeasureNumber(measure: SonarMeasure | undefined): number | undefined {
  if (measure === undefined) {
    return undefined;
  }
  const raw = measure.period?.value ?? measure.periods?.[0]?.value ?? measure.value;
  if (raw === undefined || raw.trim() === "") {
    return undefined;
  }
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) {
    throw new Error(`Invalid numeric metric "${measure.metric}": "${raw}".`);
  }
  return numeric;
}

function checkViolationMetrics(
  metrics: ReadonlyMap<string, number>,
  scope: SonarScope,
  errors: string[],
): void {
  const newViolations = metrics.get("new_violations");
  if (newViolations !== undefined) {
    if (newViolations > 0) {
      errors.push(`Expected 0 new Sonar issues, found ${newViolations}.`);
    }
    return;
  }
  if (scope.pullRequest !== undefined) {
    errors.push("SonarCloud did not report new_violations for this pull request.");
    return;
  }
  const totalViolations = metrics.get("violations");
  if (totalViolations === undefined) {
    errors.push("SonarCloud reported neither new_violations nor violations.");
  } else if (totalViolations > 0) {
    errors.push(`Expected 0 Sonar issues on baseline branch, found ${totalViolations}.`);
  }
}

function checkNewCoverageMetrics(
  metrics: ReadonlyMap<string, number>,
  minNewCoverage: number,
  errors: string[],
): void {
  const newLinesToCover = metrics.get("new_lines_to_cover") ?? 0;
  if (newLinesToCover <= 0) {
    return;
  }
  const newCoverage = metrics.get("new_coverage");
  if (newCoverage === undefined) {
    errors.push("SonarCloud did not report new_coverage for new executable lines.");
  } else if (newCoverage < minNewCoverage) {
    errors.push(
      `New-code coverage ${formatPercentFloor(newCoverage)}% is below required ${minNewCoverage}%.`,
    );
  }
}

export function assertSonarMeasures(
  measures: readonly SonarMeasure[],
  scope: SonarScope,
  minNewCoverage = DEFAULT_MIN_COVERAGE,
): ReadonlyMap<string, number> {
  const metrics = new Map<string, number>();
  for (const measure of measures) {
    const value = extractMeasureNumber(measure);
    if (value !== undefined) {
      metrics.set(measure.metric, value);
    }
  }

  const errors: string[] = [];
  checkViolationMetrics(metrics, scope, errors);
  checkNewCoverageMetrics(metrics, minNewCoverage, errors);

  if (errors.length > 0) {
    throw new Error(errors.join(" "));
  }
  return metrics;
}

export type FetchFn = (input: string | URL, init?: RequestInit) => Promise<Response>;

export async function verifySonarCloudGate(options: {
  readonly reportTaskText: string;
  readonly token: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetchFn?: FetchFn;
  readonly minNewCoverage?: number;
}): Promise<{
  readonly projectKey: string;
  readonly scope: SonarScope;
  readonly metrics: ReadonlyMap<string, number>;
}> {
  const token = options.token.trim();
  if (token === "") {
    throw new Error("SONAR_TOKEN is required to query SonarQube Cloud quality metrics.");
  }

  const metadata = parseReportTaskMetadata(options.reportTaskText);
  const scope = resolveSonarScope(options.env);
  const endpoint = new URL(`${metadata.serverUrl}/api/measures/component`);
  endpoint.searchParams.set("component", metadata.projectKey);
  endpoint.searchParams.set(
    "metricKeys",
    "new_violations,new_coverage,new_lines_to_cover,violations,coverage",
  );
  if (scope.pullRequest !== undefined) {
    endpoint.searchParams.set("pullRequest", scope.pullRequest);
  } else if (scope.branch !== undefined) {
    endpoint.searchParams.set("branch", scope.branch);
  }

  const credentials = Buffer.from(`${token}:`, "utf8").toString("base64");
  const fetchFn = options.fetchFn ?? fetch;
  const response = await fetchFn(endpoint.toString(), {
    headers: {
      Authorization: `Basic ${credentials}`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new Error(`SonarCloud measures API returned HTTP ${response.status}.`);
  }

  const parsed = sonarMeasuresResponseSchema.parse(await response.json());
  const metrics = assertSonarMeasures(
    parsed.component.measures,
    scope,
    options.minNewCoverage ?? DEFAULT_MIN_COVERAGE,
  );
  return { projectKey: metadata.projectKey, scope, metrics };
}

export interface RunSonarGateCliOptions {
  readonly cwd?: string;
  readonly argv?: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchFn?: FetchFn;
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
}

export async function runSonarGateCli(options: RunSonarGateCliOptions = {}): Promise<number> {
  const cwd = options.cwd ?? process.cwd();
  const argv = options.argv ?? process.argv;
  const env = options.env ?? process.env;
  const log = options.log ?? console.log;
  const logError = options.error ?? console.error;

  try {
    const lcovPath = resolve(cwd, "coverage/lcov.info");
    const lcovFile = Bun.file(lcovPath);
    if (!(await lcovFile.exists())) {
      throw new Error("Missing coverage/lcov.info. Run `bun run test:coverage` first.");
    }
    const lcovText = await lcovFile.text();
    const lcovSummary = parseLcovLineCoverage(lcovText, { cwd });
    assertMinimumLineCoverage(lcovSummary);
    log(
      `LCOV coverage check passed: ${lcovSummary.percent.toFixed(2)}% (${lcovSummary.coveredLines}/${lcovSummary.totalLines} lines across ${lcovSummary.files} source files).`,
    );

    if (argv.includes("--sonar")) {
      const reportTaskPath = resolve(cwd, ".scannerwork/report-task.txt");
      const reportTaskFile = Bun.file(reportTaskPath);
      if (!(await reportTaskFile.exists())) {
        throw new Error(
          "Missing .scannerwork/report-task.txt. Run SonarQube Scan before `--sonar`.",
        );
      }
      const reportTaskText = await reportTaskFile.text();
      const result = await verifySonarCloudGate({
        reportTaskText,
        token: env.SONAR_TOKEN ?? "",
        env,
        ...(options.fetchFn === undefined ? {} : { fetchFn: options.fetchFn }),
      });
      const newIssues = result.metrics.get("new_violations");
      const totalIssues = result.metrics.get("violations");
      const newCov = result.metrics.get("new_coverage");
      const totalCov = result.metrics.get("coverage");
      log(
        `SonarCloud strict gate passed for ${result.projectKey}: new_violations=${newIssues ?? "n/a"}, violations=${totalIssues ?? "n/a"}, new_coverage=${newCov ?? "n/a"}%, coverage=${totalCov ?? "n/a"}%.`,
      );
    }
    return 0;
  } catch (error) {
    logError(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await runSonarGateCli();
}
