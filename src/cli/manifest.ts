import { PUBLIC_API_VERSION } from "@capacities/api";
import { z } from "zod";
import { ERROR_CODES } from "../core/errors";
import { EXIT_CODE_DESCRIPTIONS, ExitCode } from "../core/exit-codes";
import type { JsonSchema } from "../core/fields";
import { type AnyCommandDefinition, commandName, commandSupportsDryRun } from "./command";
import {
  CLI_NAME,
  DATA_OPTION,
  DRY_RUN_OPTION,
  GLOBAL_OPTIONS,
  NON_AFFILIATION_NOTICE,
  YES_OPTION,
} from "./constants";

export interface GroupMetadata {
  readonly summary: string;
}

const jsonSchemaObjectSchema = z.record(z.string(), z.unknown());

export const optionMetadataSchema = z.object({
  flags: z.string(),
  name: z.string(),
  description: z.string(),
  type: z.enum(["string", "number", "boolean"]),
  repeatable: z.boolean().optional(),
  defaultValue: z.union([z.string(), z.number(), z.boolean()]).optional(),
  env: z.string().optional(),
});

export const commandArgumentSpecSchema = z.object({
  syntax: z.string(),
  name: z.string(),
  description: z.string(),
  required: z.boolean().optional(),
  variadic: z.boolean().optional(),
});

export const commandEnvironmentSpecSchema = z.object({
  name: z.string(),
  description: z.string(),
});

export const commandExampleSchema = z.object({
  command: z.string(),
  description: z.string(),
});

export const commandManifestEntrySchema = z.object({
  name: z.string(),
  path: z.array(z.string()),
  summary: z.string(),
  description: z.string(),
  effect: z.enum(["read", "write", "destructive"]),
  idempotent: z.boolean(),
  arguments: z.array(commandArgumentSpecSchema),
  options: z.array(optionMetadataSchema),
  environment: z.array(commandEnvironmentSpecSchema),
  examples: z.array(commandExampleSchema),
  inputSchema: jsonSchemaObjectSchema,
  outputSchema: jsonSchemaObjectSchema,
});

export const exitCodeManifestEntrySchema = z.object({
  code: z.number().int(),
  description: z.string(),
});

export const errorCodeManifestEntrySchema = z.object({
  code: z.string(),
  exitCode: z.number().int(),
  retryable: z.boolean(),
  description: z.string(),
});

export const groupManifestEntrySchema = z.object({
  name: z.string(),
  summary: z.string(),
});

export const cliSchemaManifestSchema = z.object({
  name: z.string(),
  version: z.string(),
  apiVersion: z.string(),
  notice: z.string(),
  groups: z.array(groupManifestEntrySchema),
  globalOptions: z.array(optionMetadataSchema),
  exitCodes: z.array(exitCodeManifestEntrySchema),
  errorCodes: z.array(errorCodeManifestEntrySchema),
  commands: z.array(commandManifestEntrySchema),
});

export type CommandManifestEntry = z.infer<typeof commandManifestEntrySchema>;
export type ExitCodeManifestEntry = z.infer<typeof exitCodeManifestEntrySchema>;
export type ErrorCodeManifestEntry = z.infer<typeof errorCodeManifestEntrySchema>;
export type GroupManifestEntry = z.infer<typeof groupManifestEntrySchema>;
export type CliSchemaManifest = z.infer<typeof cliSchemaManifestSchema>;

/** Locale-independent ASCII/code-unit comparator for deterministic output across all platforms. */
export function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function buildCommandManifestEntry(def: AnyCommandDefinition): CommandManifestEntry {
  const options = (def.options ?? []).map(({ field: _field, ...meta }) => meta);
  if (def.acceptsData === true) {
    options.push(DATA_OPTION);
  }
  if (commandSupportsDryRun(def)) {
    options.push(DRY_RUN_OPTION);
  }
  if (def.effect === "destructive") {
    options.push(YES_OPTION);
  }

  return {
    name: commandName(def),
    path: [...def.path],
    summary: def.summary,
    description: def.description,
    effect: def.effect,
    idempotent: def.idempotent,
    arguments: [...(def.arguments ?? [])],
    options,
    environment: [...(def.environment ?? [])],
    examples: [...def.examples],
    inputSchema: toCanonicalJsonSchema(def.input, "input"),
    outputSchema: toCanonicalJsonSchema(def.output, "output"),
  };
}

export function buildSchemaManifest(options: {
  readonly version: string;
  readonly commands: readonly AnyCommandDefinition[];
  readonly groupSummaries?: Readonly<Record<string, GroupMetadata>>;
  readonly apiVersion?: string;
}): CliSchemaManifest {
  const sortedCommands = [...options.commands]
    .sort((left, right) => compareCodeUnits(commandName(left), commandName(right)))
    .map(buildCommandManifestEntry);

  const groups: GroupManifestEntry[] = Object.entries(options.groupSummaries ?? {})
    .sort(([left], [right]) => compareCodeUnits(left, right))
    .map(([name, meta]) => ({ name, summary: meta.summary }));

  const exitCodes: ExitCodeManifestEntry[] = Object.values(ExitCode)
    .sort((a, b) => a - b)
    .map((code) => ({
      code,
      description: EXIT_CODE_DESCRIPTIONS[code],
    }));

  const errorCodes: ErrorCodeManifestEntry[] = Object.entries(ERROR_CODES)
    .sort(([left], [right]) => compareCodeUnits(left, right))
    .map(([code, def]) => ({
      code,
      exitCode: def.exitCode,
      retryable: def.retryable,
      description: def.description,
    }));

  return {
    name: CLI_NAME,
    version: options.version,
    apiVersion: options.apiVersion ?? PUBLIC_API_VERSION,
    notice: NON_AFFILIATION_NOTICE,
    groups,
    globalOptions: [...GLOBAL_OPTIONS],
    exitCodes,
    errorCodes,
    commands: sortedCommands,
  };
}

function toCanonicalJsonSchema(schema: z.ZodType, io: "input" | "output"): JsonSchema {
  return z.toJSONSchema(schema, { io, unrepresentable: "any" }) as JsonSchema;
}
