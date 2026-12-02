import { CliError } from "./errors";
import type { Environment, OutputStream } from "./io";

export const OUTPUT_MODES = ["json", "ndjson", "text"] as const;
export type OutputMode = (typeof OUTPUT_MODES)[number];

export const DEFAULT_TIMEOUT_SECONDS = 30;
export const MIN_TIMEOUT_MS = 1;
export const MAX_TIMEOUT_SECONDS = 3600;

export interface OutputOptions {
  readonly output?: string | undefined;
  readonly json?: boolean | undefined;
  readonly pretty?: boolean | undefined;
}

/**
 * Picks the output mode from the global options. JSON is the default whether or not stdout is a
 * terminal, because many agent harnesses run commands inside a pseudo-terminal.
 */
export function resolveOutputMode(options: OutputOptions): OutputMode {
  const requested: Array<{ flag: string; mode: OutputMode }> = [];

  if (options.output !== undefined) {
    if (!isOutputMode(options.output)) {
      throw new CliError("usage_error", `Unknown output mode "${options.output}".`, {
        hint: `Use one of: ${OUTPUT_MODES.join(", ")}.`,
        details: { option: "--output", allowed: OUTPUT_MODES },
      });
    }
    requested.push({ flag: `--output ${options.output}`, mode: options.output });
  }
  if (options.json === true) {
    requested.push({ flag: "--json", mode: "json" });
  }
  if (options.pretty === true) {
    requested.push({ flag: "--pretty", mode: "text" });
  }

  const modes = new Set(requested.map((entry) => entry.mode));
  if (modes.size > 1) {
    const flags = requested.map((entry) => entry.flag).join(" and ");
    throw new CliError("usage_error", `Conflicting output options: ${flags}.`, {
      hint: "Pass only one of --output, --json or --pretty.",
    });
  }

  return requested[0]?.mode ?? "json";
}

function isOutputMode(value: string): value is OutputMode {
  return (OUTPUT_MODES as readonly string[]).includes(value);
}

/** Color only for a terminal, and never when NO_COLOR is set or TERM is dumb. */
export function shouldUseColor(stream: OutputStream, env: Environment): boolean {
  if (!stream.isTTY) {
    return false;
  }
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") {
    return false;
  }
  return env.TERM !== "dumb";
}

export function resolveTimeoutMs(seconds: string | undefined): number {
  if (seconds === undefined) {
    return DEFAULT_TIMEOUT_SECONDS * 1000;
  }
  const value = Number(seconds);
  const rounded = Math.round(value * 1000);
  if (
    !Number.isFinite(value) ||
    value <= 0 ||
    rounded < MIN_TIMEOUT_MS ||
    value > MAX_TIMEOUT_SECONDS
  ) {
    throw new CliError("usage_error", `Invalid timeout "${seconds}".`, {
      hint: `Pass a number of seconds between 0.001 and ${MAX_TIMEOUT_SECONDS}, for example --timeout 60.`,
      details: { option: "--timeout", minSeconds: 0.001, maxSeconds: MAX_TIMEOUT_SECONDS },
    });
  }
  return rounded;
}
