import { CliError } from "./errors";
import type { InputStream, OutputStream } from "./io";
import { formatShellCommand } from "./shell-quote";

export interface ConfirmOptions {
  readonly yes: boolean;
  readonly argv: readonly string[];
  readonly prompt: string;
  readonly stdin: InputStream;
  readonly stderr: OutputStream;
  readonly programName?: string;
  readonly platform?: NodeJS.Platform;
}

/**
 * Ensures a destructive command has caller confirmation.
 * `--yes` passes immediately; in an interactive terminal it asks `[y/N]`; otherwise it fails
 * with `confirmation_required` (exit code 9) and suggests re-running the exact command with `--yes`.
 */
export async function confirmDestructiveAction(options: ConfirmOptions): Promise<void> {
  if (options.yes) {
    return;
  }

  const programName = options.programName ?? "capacities";
  const platform = options.platform ?? process.platform;
  const argvWithYes = buildArgvWithYes(options.argv);
  const commandWithYes = buildCommandWithYes(options.argv, programName, platform);
  const shell = platform === "win32" ? "powershell" : "posix";

  if (!options.stdin.isTTY || !options.stderr.isTTY) {
    throw new CliError(
      "confirmation_required",
      "Confirmation is required for this destructive command.",
      {
        hint: "Re-run the command with --yes to confirm.",
        details: { argv: [programName, ...argvWithYes], shell },
        nextSteps: [
          {
            command: commandWithYes,
            description: "Run the command again with confirmation.",
          },
        ],
      },
    );
  }

  const answer = (await options.stdin.readLine(`${options.prompt} [y/N] `, options.stderr))
    .trim()
    .toLowerCase();
  if (answer === "y" || answer === "yes") {
    return;
  }

  throw new CliError(
    "confirmation_required",
    "Action cancelled because confirmation was not given.",
    {
      hint: "Re-run the command with --yes to proceed without prompting.",
      details: { argv: [programName, ...argvWithYes], shell },
      nextSteps: [
        {
          command: commandWithYes,
          description: "Run the command again with confirmation.",
        },
      ],
    },
  );
}

/** Inserts `--yes` before any `--` option terminator so it is always parsed as an option. */
export function buildArgvWithYes(argv: readonly string[]): string[] {
  const separatorIndex = argv.indexOf("--");
  const optionRegion = separatorIndex === -1 ? argv : argv.slice(0, separatorIndex);
  if (optionRegion.includes("--yes")) {
    return [...argv];
  }
  if (separatorIndex === -1) {
    return [...argv, "--yes"];
  }
  return [...argv.slice(0, separatorIndex), "--yes", ...argv.slice(separatorIndex)];
}

export function buildCommandWithYes(
  argv: readonly string[],
  programName = "capacities",
  platform: NodeJS.Platform = process.platform,
): string {
  return formatShellCommand(programName, buildArgvWithYes(argv), platform);
}
