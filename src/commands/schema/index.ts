import { z } from "zod";
import { type AnyCommandDefinition, commandName, defineCommand } from "../../cli/command";
import { CLI_NAME } from "../../cli/constants";
import {
  buildCommandManifestEntry,
  buildSchemaManifest,
  type CliSchemaManifest,
  type CommandManifestEntry,
  cliSchemaManifestSchema,
  commandManifestEntrySchema,
  compareCodeUnits,
} from "../../cli/manifest";
import { suggestClosest } from "../../cli/suggest";
import { CliError, type NextStep } from "../../core/errors";
import { formatFields, formatTable } from "../../core/style";
import { CLI_VERSION } from "../../version";

const schemaInputSchema = z.object({
  command: z.array(z.string()).optional(),
});

const schemaOutputSchema = z.union([cliSchemaManifestSchema, commandManifestEntrySchema]);

export const schemaCommand = defineCommand({
  path: ["schema"],
  summary: "Print the machine-readable schema manifest for all commands or one command.",
  description:
    "Use this command to discover every command, its effect, examples, input and output JSON Schemas, global options, exit codes and error codes offline without a token or network access.",
  effect: "read",
  idempotent: true,
  arguments: [
    {
      syntax: "[command...]",
      name: "command",
      description: "Optional command path to inspect, for example `space get`.",
      required: false,
      variadic: true,
    },
  ],
  examples: [
    {
      command: "capacities schema",
      description: "Print the full CLI schema manifest as JSON.",
    },
    {
      command: "capacities schema space get",
      description: "Print the manifest entry for `space get`.",
    },
  ],
  input: schemaInputSchema,
  output: schemaOutputSchema,
  renderText(data, style) {
    if ("commands" in data) {
      const manifest: CliSchemaManifest = data;
      const header = formatFields(
        [
          ["CLI", `${manifest.name} ${manifest.version}`],
          ["API Version", manifest.apiVersion],
          ["Commands", String(manifest.commands.length)],
        ],
        style,
      );
      const table = formatTable(
        manifest.commands,
        [
          { header: "COMMAND", value: (row) => row.name },
          { header: "EFFECT", value: (row) => row.effect },
          { header: "SUMMARY", value: (row) => row.summary },
        ],
        style,
      );
      return `${header}\n\n${table}`;
    }

    const entry: CommandManifestEntry = data;
    return [
      formatFields(
        [
          ["Command", entry.name],
          ["Summary", entry.summary],
          ["Effect", `${entry.effect} (${entry.idempotent ? "idempotent" : "not idempotent"})`],
        ],
        style,
      ),
      "",
      JSON.stringify(entry, null, 2),
    ].join("\n");
  },
  async run(input, context) {
    const requestedPath = input.command ?? [];
    if (requestedPath.length === 0) {
      return buildSchemaManifest({
        version: CLI_VERSION,
        commands: context.commands,
        groupSummaries: context.groupSummaries,
      });
    }

    const target = requestedPath.join(" ");
    const match = context.commands.find((cmd) => commandName(cmd) === target);
    if (match !== undefined) {
      return buildCommandManifestEntry(match);
    }

    const allNames = context.commands.map(commandName);
    const sameGroup = context.commands
      .filter((cmd) => cmd.path[0] === requestedPath[0])
      .map(commandName);
    let suggestions = suggestClosest(target, sameGroup.length > 0 ? sameGroup : allNames);
    if (suggestions.length === 0 && sameGroup.length > 0) {
      suggestions = [...sameGroup].sort(compareCodeUnits).slice(0, 3);
    }

    const nextSteps: NextStep[] = suggestions.map((suggestion) => ({
      command: `${CLI_NAME} schema ${suggestion}`,
      description: `Inspect the schema for \`${suggestion}\`.`,
    }));

    throw new CliError("usage_error", `Unknown command path "${target}".`, {
      hint:
        suggestions.length > 0
          ? `Did you mean: ${suggestions.join(", ")}?`
          : "Run `capacities schema` to list all commands.",
      details: { path: target, suggestions },
      ...(nextSteps.length > 0 && { nextSteps }),
    });
  },
});

export const SCHEMA_COMMANDS: readonly AnyCommandDefinition[] = [schemaCommand];
