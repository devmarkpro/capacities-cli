import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { CLI_VERSION } from "../../src/version";

export const EXPECTED_CLI_VERSION = process.env.CAPACITIES_E2E_VERSION ?? CLI_VERSION;

export interface CliRunOptions {
  readonly argv: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly stdin?: string | "open-idle" | { readonly partialThenIdle: string };
}

export interface CliRunResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

const REPO_ROOT = resolve(import.meta.dir, "../..");

function resolveBinaryPath(override: string): string {
  const candidate = resolve(REPO_ROOT, override);
  if (process.platform === "win32" && !candidate.endsWith(".exe") && !existsSync(candidate)) {
    const withExe = `${candidate}.exe`;
    if (existsSync(withExe)) {
      return withExe;
    }
  }
  return candidate;
}

/**
 * Runs the CLI as a real subprocess, using either the compiled binary in `CAPACITIES_E2E_BINARY`
 * or `bun run src/bin.ts` from source. Always isolates keychain and API URL by default so tests
 * can never touch a developer's real keychain or hit the live Capacities API.
 */
export async function runCliSubprocess(options: CliRunOptions): Promise<CliRunResult> {
  const binaryOverride = process.env.CAPACITIES_E2E_BINARY?.trim();
  const command =
    binaryOverride !== undefined && binaryOverride !== ""
      ? [resolveBinaryPath(binaryOverride), ...options.argv]
      : [process.execPath, "run", resolve(REPO_ROOT, "src/bin.ts"), ...options.argv];

  // Start from a minimal sanitized env so a developer's CAPACITIES_API_TOKEN never leaks into tests.
  const env: Record<string, string> = {
    // Default to an unroutable localhost discard port and disabled keychain so a test that forgets
    // to set CAPACITIES_API_URL can never reach the live API or real OS keychain.
    CAPACITIES_API_URL: "http://127.0.0.1:9",
    CAPACITIES_NO_KEYCHAIN: "1",
  };
  for (const key of ["PATH", "HOME", "USER", "TMPDIR", "TEMP", "TMP", "SYSTEMROOT", "COMSPEC"]) {
    const val = process.env[key];
    if (val !== undefined) {
      env[key] = val;
    }
  }
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === undefined) {
      delete env[key];
    } else {
      env[key] = value;
    }
  }

  const isOpenPipe =
    options.stdin === "open-idle" || (typeof options.stdin === "object" && options.stdin !== null);
  const stdinConfig = isOpenPipe
    ? "pipe"
    : options.stdin !== undefined
      ? new TextEncoder().encode(options.stdin)
      : "ignore";

  const proc = Bun.spawn(command, {
    cwd: REPO_ROOT,
    env,
    stdin: stdinConfig,
    stdout: "pipe",
    stderr: "pipe",
  });

  if (
    typeof options.stdin === "object" &&
    options.stdin !== null &&
    proc.stdin &&
    typeof proc.stdin !== "number"
  ) {
    proc.stdin.write(options.stdin.partialThenIdle);
    proc.stdin.flush();
  }

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (isOpenPipe && proc.stdin && typeof proc.stdin !== "number") {
    try {
      proc.stdin.end();
    } catch {
      // Pipe already closed on child exit.
    }
  }

  return { exitCode, stdout, stderr };
}
