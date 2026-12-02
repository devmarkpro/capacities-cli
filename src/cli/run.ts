import { COMMANDS, GROUP_SUMMARIES } from "../commands";
import type { ExitCode } from "../core/exit-codes";
import { CLI_VERSION } from "../version";
import { runCli as executeCli } from "./program";
import type { Runtime } from "./runtime";

export async function runCli(argv: readonly string[], runtime: Runtime): Promise<ExitCode> {
  return executeCli({
    argv,
    version: CLI_VERSION,
    commands: COMMANDS,
    groupSummaries: GROUP_SUMMARIES,
    runtime,
  });
}
