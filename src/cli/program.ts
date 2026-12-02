import { Command, CommanderError } from "commander";
import { z } from "zod";
import { confirmDestructiveAction } from "../core/confirm";
import {
  type OutputMode,
  resolveOutputMode,
  resolveTimeoutMs,
  shouldUseColor,
} from "../core/context";
import { createDryRunResult, DryRunInterrupt } from "../core/dry-run";
import { CliError, type NextStep, toCliError } from "../core/errors";
import { ExitCode } from "../core/exit-codes";
import {
  assertFieldPathsExist,
  type JsonSchema,
  parseFieldPaths,
  selectFields,
} from "../core/fields";
import { mergeBody, readDataOption, validateInput } from "../core/input";
import { Output } from "../core/output";
import { streamAllPages } from "../core/pagination";
import { createStyle } from "../core/style";
import {
  type AnyCommandDefinition,
  commandName,
  commandSupportsDryRun,
  validateRegistry,
} from "./command";
import {
  CLI_NAME,
  DATA_OPTION,
  DRY_RUN_OPTION,
  GLOBAL_OPTIONS,
  NON_AFFILIATION_NOTICE,
  type OptionMetadata,
  YES_OPTION,
} from "./constants";
import { compareCodeUnits, type GroupMetadata } from "./manifest";
import type { Runtime } from "./runtime";
import { suggestClosest } from "./suggest";

export interface ProgramConfig {
  readonly version: string;
  readonly commands: readonly AnyCommandDefinition[];
  readonly runtime: Runtime;
  readonly argv: readonly string[];
  readonly groupSummaries?: Readonly<Record<string, GroupMetadata>>;
}

export interface ParsedCommandInvocation {
  readonly command: AnyCommandDefinition;
  readonly rawArgs: Record<string, unknown>;
  readonly rawOptions: Record<string, unknown>;
  readonly optionSources: Readonly<Record<string, string | undefined>>;
  readonly globalOptions: GlobalOptionValues;
}

export interface GlobalOptionValues {
  readonly output?: string | undefined;
  readonly json?: boolean | undefined;
  readonly pretty?: boolean | undefined;
  readonly fields?: string | undefined;
  readonly timeout?: string | undefined;
}

function configureCommand(command: Command, runtime: Runtime): Command {
  return command
    .showHelpAfterError(false)
    .showSuggestionAfterError(false)
    .exitOverride()
    .configureOutput({
      writeOut: (text) => runtime.stdout.write(text),
      writeErr: () => {
        // Errors are formatted by our top-level error handler in the requested output mode.
      },
      outputError: () => {
        // Suppress commander's default stderr error text.
      },
    })
    .configureHelp({
      showGlobalOptions: true,
      sortSubcommands: true,
    });
}

/**
 * Builds the commander tree from the command registry so help, argument parsing and the `schema`
 * manifest all share one source of truth.
 */
export function buildProgram(
  config: ProgramConfig,
  onCommand: (invocation: ParsedCommandInvocation) => Promise<void>,
): Command {
  const registryErrors = validateRegistry(config.commands);
  if (registryErrors.length > 0) {
    throw new CliError("internal_error", `Invalid command registry:\n${registryErrors.join("\n")}`);
  }

  const root = configureCommand(new Command(), config.runtime)
    .name(CLI_NAME)
    .description("Agent-friendly command line interface for the Capacities API.")
    .version(config.version, "-V, --version", "Print the CLI version.");

  for (const option of GLOBAL_OPTIONS) {
    addOptionToCommand(root, option);
  }

  root.addHelpText(
    "after",
    [
      "",
      "Discovery:",
      "  Run `capacities schema` for a machine-readable JSON manifest of all commands, schemas and exit codes.",
      "",
      `Notice: ${NON_AFFILIATION_NOTICE}`,
    ].join("\n"),
  );

  const groups = new Map<string, Command>();
  const groupSummaries = config.groupSummaries ?? {};

  for (const def of config.commands) {
    let parent = root;
    const prefix: string[] = [];

    for (const segment of def.path.slice(0, -1)) {
      prefix.push(segment);
      const groupKey = prefix.join(" ");
      let group = groups.get(groupKey);
      if (group === undefined) {
        group = configureCommand(parent.command(segment), config.runtime).description(
          groupSummaries[groupKey]?.summary ?? `Commands for ${groupKey}.`,
        );
        groups.set(groupKey, group);
      }
      parent = group;
    }

    const leafName = def.path.at(-1);
    if (leafName === undefined) {
      continue;
    }

    const cmd = configureCommand(parent.command(leafName), config.runtime)
      .summary(def.summary)
      .description(`${def.summary}\n\n${def.description}`);

    for (const arg of def.arguments ?? []) {
      cmd.argument(arg.syntax, arg.description);
    }

    for (const option of def.options ?? []) {
      addOptionToCommand(cmd, option);
    }

    if (def.acceptsData === true) {
      addOptionToCommand(cmd, DATA_OPTION);
    }
    if (commandSupportsDryRun(def)) {
      addOptionToCommand(cmd, DRY_RUN_OPTION);
    }
    if (def.effect === "destructive") {
      addOptionToCommand(cmd, YES_OPTION);
    }

    cmd.addHelpText("after", formatCommandHelpFooter(def));

    cmd.action(async (...actionArgs: unknown[]) => {
      // Commander passes: ...positionalArgs, optionsObject, commandInstance.
      const commandInstance = actionArgs.at(-1) as Command;
      const localOptions = commandInstance.opts<Record<string, unknown>>();
      const globalOptions = commandInstance.optsWithGlobals<GlobalOptionValues>();
      const optionSources: Record<string, string | undefined> = {};
      for (const optSpec of def.options ?? []) {
        optionSources[optSpec.name] = commandInstance.getOptionValueSource(optSpec.name);
      }
      const rawArgs: Record<string, unknown> = {};
      for (const [index, argSpec] of (def.arguments ?? []).entries()) {
        const value = actionArgs[index];
        if (value !== undefined) {
          rawArgs[argSpec.name] = value;
        }
      }
      await onCommand({
        command: def,
        rawArgs,
        rawOptions: localOptions,
        optionSources,
        globalOptions,
      });
    });
  }

  return root;
}

function addOptionToCommand(command: Command, option: OptionMetadata): void {
  const parts = [option.description];
  if (option.env !== undefined) {
    parts.push(`(env: ${option.env})`);
  }
  const description = parts.join(" ");
  if (option.repeatable === true) {
    command.option<string[]>(option.flags, description, (value, previous) => [
      ...(previous ?? []),
      value,
    ]);
    return;
  }
  if (option.defaultValue !== undefined && option.type !== "boolean") {
    // Do not set commander defaults for global output/timeout options so we can tell when the
    // caller explicitly passed them (for conflict checks and validation).
    if (option.name === "output" || option.name === "timeout") {
      command.option(option.flags, `${description} (default: ${String(option.defaultValue)})`);
      return;
    }
    command.option(option.flags, description, String(option.defaultValue));
    return;
  }
  command.option(option.flags, description);
}

function coerceCliOptionValue(option: OptionMetadata, raw: unknown): unknown {
  if (option.type !== "number") {
    return raw;
  }
  if (Array.isArray(raw)) {
    return raw.map((item) => coerceNumberString(item));
  }
  return coerceNumberString(raw);
}

function coerceNumberString(raw: unknown): unknown {
  if (typeof raw !== "string") {
    return raw;
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return raw;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : raw;
}

function formatCommandHelpFooter(def: AnyCommandDefinition): string {
  const lines: string[] = [""];
  lines.push("Effect:");
  const sideEffects =
    def.effect === "read"
      ? "read-only (does not modify data)"
      : def.effect === "write"
        ? "write (modifies data)"
        : "destructive (permanently removes or alters data; requires confirmation or --yes)";
  lines.push(
    `  ${def.effect}, ${def.idempotent ? "idempotent" : "not idempotent"} - ${sideEffects}`,
  );

  lines.push("");
  lines.push("Examples:");
  for (const example of def.examples) {
    lines.push(`  $ ${example.command}`);
    lines.push(`    ${example.description}`);
  }

  if (def.environment !== undefined && def.environment.length > 0) {
    lines.push("");
    lines.push("Environment:");
    for (const envVar of def.environment) {
      lines.push(`  ${envVar.name}  ${envVar.description}`);
    }
  }

  return lines.join("\n");
}

/**
 * Runs the CLI against `argv` and `runtime` and returns the process exit code.
 * Never throws: every error is converted into a `CliError` and rendered to stderr.
 */
export async function runCli(options: {
  readonly argv: readonly string[];
  readonly version: string;
  readonly commands: readonly AnyCommandDefinition[];
  readonly runtime: Runtime;
  readonly groupSummaries?: Readonly<Record<string, GroupMetadata>>;
}): Promise<ExitCode> {
  const { argv, version, commands, runtime } = options;
  const groupSummaries = options.groupSummaries ?? {};
  let output = buildFallbackOutput(argv, runtime);
  output.registerSecret(runtime.env.CAPACITIES_API_TOKEN);

  try {
    const program = buildProgram(
      { version, commands, runtime, argv, groupSummaries },
      async (invocation) => {
        const mode = resolveOutputMode({
          output: invocation.globalOptions.output,
          json: invocation.globalOptions.json,
          pretty: invocation.globalOptions.pretty,
        });
        const timeoutMs = resolveTimeoutMs(invocation.globalOptions.timeout);
        const stdoutStyle = createStyle(shouldUseColor(runtime.stdout, runtime.env));
        const stderrStyle = createStyle(shouldUseColor(runtime.stderr, runtime.env));
        const def = invocation.command;
        const resultMode = resolveResultMode(invocation.globalOptions, def, mode);
        output = new Output(
          mode,
          runtime.stdout,
          runtime.stderr,
          stdoutStyle,
          stderrStyle,
          resultMode,
        );
        output.registerSecret(runtime.env.CAPACITIES_API_TOKEN);
        const dryRun = invocation.rawOptions.dryRun === true;
        const yes = invocation.rawOptions.yes === true;

        const explicitFlagValues: Record<string, unknown> = {};
        const defaultedFlagValues: Record<string, unknown> = {};
        for (const optSpec of def.options ?? []) {
          const rawVal = invocation.rawOptions[optSpec.name];
          if (rawVal === undefined) {
            continue;
          }
          const targetField = optSpec.field ?? optSpec.name;
          const val = coerceCliOptionValue(optSpec, rawVal);
          const source = invocation.optionSources[optSpec.name];
          if (source === "default") {
            defaultedFlagValues[targetField] = val;
          } else {
            explicitFlagValues[targetField] = val;
          }
        }

        const hasData = def.acceptsData === true && typeof invocation.rawOptions.data === "string";
        const dataSource = hasData ? (invocation.rawOptions.data as string) : undefined;
        const readData =
          dataSource !== undefined
            ? () => readDataOption(dataSource, runtime.stdin, runtime.readFile)
            : undefined;

        let candidateInput: Record<string, unknown>;
        if (def.normalizeInput !== undefined) {
          candidateInput = await def.normalizeInput({
            args: invocation.rawArgs,
            flags: explicitFlagValues,
            defaults: defaultedFlagValues,
            ...(dataSource !== undefined && readData !== undefined && { dataSource, readData }),
            runtime: { stdin: runtime.stdin, readFile: runtime.readFile },
          });
        } else if (readData !== undefined) {
          candidateInput = mergeBody(await readData(), {
            ...invocation.rawArgs,
            ...explicitFlagValues,
          });
          for (const [field, value] of Object.entries(defaultedFlagValues)) {
            if (!Object.hasOwn(candidateInput, field)) {
              candidateInput[field] = value;
            }
          }
        } else {
          candidateInput = {
            ...defaultedFlagValues,
            ...invocation.rawArgs,
            ...explicitFlagValues,
          };
        }

        const validatedInput = validateInput(def.input, candidateInput);

        const fieldPaths =
          invocation.globalOptions.fields !== undefined
            ? parseFieldPaths(invocation.globalOptions.fields)
            : undefined;
        if (fieldPaths !== undefined) {
          if (fieldPaths.length === 0) {
            throw new CliError("usage_error", "--fields requires at least one field path.", {
              hint: "Pass a comma-separated list of field paths, for example --fields id,title.",
              details: { option: "--fields" },
            });
          }
          const outputJsonSchema = z.toJSONSchema(def.output, {
            io: "output",
            unrepresentable: "any",
          }) as JsonSchema;
          assertFieldPathsExist(fieldPaths, outputJsonSchema);
        }

        if (def.effect === "destructive" && !dryRun) {
          const prompt =
            typeof def.confirmPrompt === "function"
              ? def.confirmPrompt(validatedInput)
              : (def.confirmPrompt ?? `Proceed with ${CLI_NAME} ${commandName(def)}?`);
          await confirmDestructiveAction({
            yes,
            argv,
            prompt,
            stdin: runtime.stdin,
            stderr: runtime.stderr,
            programName: CLI_NAME,
          });
        }

        let streamed = false;
        try {
          const result = await def.run(validatedInput, {
            runtime,
            output,
            mode,
            timeoutMs,
            dryRun,
            yes,
            argv,
            commands,
            groupSummaries,
            async streamPaginated(streamOptions) {
              await streamAllPages({
                initialCursor: streamOptions.initialCursor,
                fetchPage: streamOptions.fetchPage,
                responseSchema: streamOptions.responseSchema,
                output,
                fieldPaths,
                argv,
                programName: CLI_NAME,
                onStreamStart: () => {
                  streamed = true;
                },
              });
              return { items: [], nextCursor: null };
            },
          });
          if (streamed) {
            return;
          }
          if (fieldPaths !== undefined) {
            if (resultMode === "text") {
              output.warning({
                code: "fields_ignored_in_text_mode",
                message:
                  "--fields applies to JSON output only and is ignored in --pretty / text mode.",
              });
              output.result(result, (data, style) => def.renderText(data, style));
            } else {
              output.result(selectFields(result, fieldPaths));
            }
          } else {
            output.result(result, (data, style) => def.renderText(data, style));
          }
        } catch (error) {
          if (error instanceof DryRunInterrupt) {
            const dryRunResult = createDryRunResult(error.request);
            output.result(dryRunResult, (data, style) =>
              [
                style.bold("Dry run (no request sent):"),
                `${data.request.method} ${data.request.url}`,
                ...(data.request.body !== undefined
                  ? [JSON.stringify(data.request.body, null, 2)]
                  : []),
              ].join("\n"),
            );
            return;
          }
          throw error;
        }
      },
    );

    if (argv.length === 0) {
      program.outputHelp();
      return ExitCode.Success;
    }

    // Reject --token early (stopping at `--`) before commander reports an unknown option.
    // Erring on the safe side if `--token` appears before `--` ensures users always get the hint.
    if (hasTokenFlagBeforeTerminator(argv)) {
      throw new CliError("usage_error", "Passing the API token as an option is not supported.", {
        hint: "Set the CAPACITIES_API_TOKEN environment variable or run `capacities auth login` so the token does not appear in process listings or shell history.",
        details: { option: "--token" },
        nextSteps: [
          {
            command: "capacities auth login",
            description: "Store your Capacities API token securely in the OS keychain.",
          },
        ],
      });
    }

    await program.parseAsync([...argv], { from: "user" });
    return ExitCode.Success;
  } catch (error) {
    if (error instanceof CommanderError) {
      if (
        error.code === "commander.helpDisplayed" ||
        error.code === "commander.version" ||
        (error.code === "commander.help" && error.exitCode === 0)
      ) {
        return ExitCode.Success;
      }
      const mapped = mapCommanderError(error, argv, commands, groupSummaries);
      output.error(mapped);
      return mapped.exitCode;
    }

    const cliError = toCliError(error);
    output.error(cliError);
    return cliError.exitCode;
  }
}

function hasTokenFlagBeforeTerminator(argv: readonly string[]): boolean {
  for (const arg of argv) {
    if (arg === "--") {
      return false;
    }
    if (arg === "--token" || arg.startsWith("--token=")) {
      return true;
    }
  }
  return false;
}

function buildFallbackOutput(argv: readonly string[], runtime: Runtime): Output {
  const mode = preScanOutputMode(argv);
  const stdoutStyle = createStyle(shouldUseColor(runtime.stdout, runtime.env));
  const stderrStyle = createStyle(shouldUseColor(runtime.stderr, runtime.env));
  return new Output(mode, runtime.stdout, runtime.stderr, stdoutStyle, stderrStyle);
}

/**
 * Best-effort scan of argv before commander runs so parse errors still render in `--pretty` or
 * `--output text` mode when requested.
 */
function preScanOutputMode(argv: readonly string[]): "json" | "ndjson" | "text" {
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--") break;
    if (arg === "--pretty") {
      return "text";
    }
    if (arg === "--output" && index + 1 < argv.length) {
      const mode = argv[index + 1];
      if (mode === "text" || mode === "ndjson" || mode === "json") {
        return mode;
      }
    }
    if (arg?.startsWith("--output=")) {
      const mode = arg.slice("--output=".length);
      if (mode === "text" || mode === "ndjson" || mode === "json") {
        return mode;
      }
    }
  }
  return "json";
}

function mapCommanderError(
  error: CommanderError,
  argv: readonly string[],
  commands: readonly AnyCommandDefinition[],
  groupSummaries: Readonly<Record<string, GroupMetadata>>,
): CliError {
  if (error.code === "commander.help") {
    // A command group was invoked without a subcommand (for example `capacities space`).
    const groupPath = extractPositionalPrefix(argv, commands);
    const groupKey = groupPath.join(" ");
    const subcommands = commands
      .filter(
        (cmd) =>
          cmd.path.length > groupPath.length &&
          groupPath.every((segment, index) => cmd.path[index] === segment),
      )
      .sort((a, b) => compareCodeUnits(commandName(a), commandName(b)));

    const subcommandNames = subcommands.map(commandName);
    const nextSteps: NextStep[] = subcommands.map((cmd) => ({
      command: `${CLI_NAME} ${commandName(cmd)}`,
      description: cmd.summary,
    }));

    return new CliError(
      "usage_error",
      groupKey === "" ? "Missing command." : `Command group "${groupKey}" requires a subcommand.`,
      {
        hint:
          subcommandNames.length > 0
            ? `Available subcommands: ${subcommandNames.join(", ")}.`
            : "Run `capacities --help` to see available commands.",
        ...(nextSteps.length > 0 && { nextSteps }),
      },
    );
  }

  if (error.code === "commander.unknownCommand") {
    return buildUnknownCommandError(argv, commands, groupSummaries);
  }

  if (error.code === "commander.unknownOption") {
    const cleaned = cleanCommanderMessage(error.message);
    return new CliError("usage_error", cleaned, {
      hint: "Run the command with --help to see its supported options.",
    });
  }

  return new CliError("usage_error", cleanCommanderMessage(error.message), {
    hint: "Run the command with --help to see usage details.",
  });
}

function buildUnknownCommandError(
  argv: readonly string[],
  commands: readonly AnyCommandDefinition[],
  groupSummaries: Readonly<Record<string, GroupMetadata>>,
): CliError {
  const positionals = extractPositionalPrefix(argv, commands);
  const fullTyped = positionals.join(" ");
  const topLevelCandidates = [
    ...new Set(commands.map((cmd) => cmd.path[0]).filter((s): s is string => s !== undefined)),
  ];
  const fullCandidates = commands.map(commandName);

  const firstToken = positionals[0] ?? "";
  let suggestions: string[];

  if (firstToken !== "" && !topLevelCandidates.includes(firstToken)) {
    // Typo in top-level command/group (for example `capacities spaec get` -> `capacities space`).
    suggestions = suggestClosest(firstToken, topLevelCandidates);
  } else {
    // Top-level group is valid, so suggest full command paths inside that group first.
    const groupCommands = commands.filter((cmd) => cmd.path[0] === firstToken).map(commandName);
    suggestions = suggestClosest(
      fullTyped,
      groupCommands.length > 0 ? groupCommands : fullCandidates,
    );
    if (suggestions.length === 0 && groupCommands.length > 0) {
      suggestions = [...groupCommands].sort(compareCodeUnits).slice(0, 3);
    }
  }

  const nextSteps: NextStep[] = suggestions.map((suggestion) => ({
    command: `${CLI_NAME} ${suggestion}`,
    description: describeSuggestion(suggestion, commands, groupSummaries),
  }));

  return new CliError("usage_error", `Unknown command "${fullTyped || firstToken}".`, {
    hint:
      suggestions.length > 0
        ? `Did you mean: ${suggestions.map((s) => `${CLI_NAME} ${s}`).join(", ")}?`
        : "Run `capacities --help` or `capacities schema` to list available commands.",
    ...(nextSteps.length > 0 && { nextSteps }),
  });
}

function describeSuggestion(
  suggestion: string,
  commands: readonly AnyCommandDefinition[],
  groupSummaries: Readonly<Record<string, GroupMetadata>>,
): string {
  const exact = commands.find((cmd) => commandName(cmd) === suggestion);
  if (exact !== undefined) {
    return exact.summary;
  }
  const groupSummary = groupSummaries[suggestion]?.summary;
  if (groupSummary !== undefined) {
    return groupSummary;
  }
  return `Run \`${CLI_NAME} ${suggestion} --help\` to see subcommands.`;
}

function collectValueTakingOptions(commands: readonly AnyCommandDefinition[]): Set<string> {
  const result = new Set<string>();
  const allOptions: OptionMetadata[] = [
    ...GLOBAL_OPTIONS,
    DATA_OPTION,
    ...commands.flatMap((cmd) => cmd.options ?? []),
  ];
  for (const opt of allOptions) {
    if (!opt.flags.includes("<") && !opt.flags.includes("[")) {
      continue;
    }
    for (const token of opt.flags.split(/[,\s]+/)) {
      if (token.startsWith("-")) {
        result.add(token);
      }
    }
  }
  return result;
}

function extractPositionalPrefix(
  argv: readonly string[],
  commands: readonly AnyCommandDefinition[],
): string[] {
  const positionals: string[] = [];
  const optionsWithValue = collectValueTakingOptions(commands);
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === undefined) continue;
    if (arg === "--") break;
    if (arg.startsWith("-")) {
      if (optionsWithValue.has(arg)) {
        index += 1;
      }
      continue;
    }
    positionals.push(arg);
  }
  return positionals;
}

function resolveResultMode(
  globalOptions: GlobalOptionValues,
  def: AnyCommandDefinition,
  mode: OutputMode,
): OutputMode {
  const hasExplicitOutput =
    globalOptions.output !== undefined ||
    globalOptions.json === true ||
    globalOptions.pretty === true;
  return hasExplicitOutput ? mode : (def.defaultResultMode ?? mode);
}

function cleanCommanderMessage(message: string): string {
  return message.replace(/^error:\s*/i, "").trim();
}
