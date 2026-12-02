import type { z } from "zod";
import type { OutputMode } from "../core/context";
import type { Output } from "../core/output";
import type { ApiListPage, PaginatedResult } from "../core/pagination";
import type { Style } from "../core/style";
import type { GroupMetadata } from "./manifest";
import type { Runtime } from "./runtime";

export type CommandEffect = "read" | "write" | "destructive";

export interface CommandExample {
  readonly command: string;
  readonly description: string;
}

export interface CommandArgumentSpec {
  readonly syntax: string;
  readonly name: string;
  readonly description: string;
  readonly required?: boolean;
  readonly variadic?: boolean;
}

export interface CommandOptionSpec {
  readonly flags: string;
  readonly name: string;
  readonly description: string;
  readonly type: "string" | "number" | "boolean";
  /** When true, repeating the option collects values into an array. */
  readonly repeatable?: boolean;
  readonly defaultValue?: string | number | boolean;
  readonly env?: string;
  /** Optional input/body field name when different from the Commander option name. */
  readonly field?: string;
}

export interface CommandEnvironmentSpec {
  readonly name: string;
  readonly description: string;
}

export interface CommandExecutionContext {
  readonly runtime: Runtime;
  readonly output: Output;
  readonly mode: OutputMode;
  readonly timeoutMs: number;
  readonly dryRun: boolean;
  readonly yes: boolean;
  readonly argv: readonly string[];
  readonly commands: readonly AnyCommandDefinition[];
  readonly groupSummaries: Readonly<Record<string, GroupMetadata>>;
  /**
   * Streams every page of a paginated endpoint as NDJSON items (respecting `--fields` and
   * enriching mid-stream HTTP 429 errors with `details.nextCursor`).
   */
  streamPaginated<Item>(options: {
    readonly initialCursor?: string | undefined;
    readonly fetchPage: (cursor: string | undefined) => Promise<ApiListPage<Item>>;
    readonly responseSchema: z.ZodType<ApiListPage<Item>>;
  }): Promise<PaginatedResult<Item>>;
}

export interface RawCommandInput {
  readonly args: Readonly<Record<string, unknown>>;
  readonly flags: Readonly<Record<string, unknown>>;
  readonly defaults: Readonly<Record<string, unknown>>;
  readonly dataSource?: string;
  readonly readData?: () => Promise<unknown>;
  readonly runtime: Pick<Runtime, "stdin" | "readFile">;
}

export interface CommandDefinition<
  InputSchema extends z.ZodType = z.ZodType,
  OutputSchema extends z.ZodType = z.ZodType,
> {
  readonly path: readonly string[];
  readonly summary: string;
  readonly description: string;
  readonly examples: readonly CommandExample[];
  /** Optional default mode for stdout results when the caller passes no explicit output option. */
  readonly defaultResultMode?: OutputMode;
  readonly effect: CommandEffect;
  readonly idempotent: boolean;
  /** Whether the command supports `--dry-run`. Defaults to true for non-read commands. */
  readonly supportsDryRun?: boolean;
  /** Whether the command accepts a raw JSON body through `--data`. */
  readonly acceptsData?: boolean;
  readonly arguments?: readonly CommandArgumentSpec[];
  readonly options?: readonly CommandOptionSpec[];
  readonly environment?: readonly CommandEnvironmentSpec[];
  readonly confirmPrompt?: string | ((input: z.output<InputSchema>) => string);
  /**
   * Optional pre-validation hook to map CLI convenience flags into nested or renamed API body
   * fields and check conflicts against `--data` before Zod validation runs.
   */
  readonly normalizeInput?: (
    raw: RawCommandInput,
  ) => Record<string, unknown> | Promise<Record<string, unknown>>;
  readonly input: InputSchema;
  readonly output: OutputSchema;
  renderText(data: z.output<OutputSchema>, style: Style): string;
  run(
    input: z.output<InputSchema>,
    context: CommandExecutionContext,
  ): Promise<z.output<OutputSchema>>;
}

// biome-ignore lint/suspicious/noExplicitAny: command arrays hold definitions with distinct Zod schemas
export type AnyCommandDefinition = CommandDefinition<z.ZodType<any, any>, z.ZodType<any, any>>;

export function defineCommand<InputSchema extends z.ZodType, OutputSchema extends z.ZodType>(
  definition: CommandDefinition<InputSchema, OutputSchema>,
): CommandDefinition<InputSchema, OutputSchema> {
  return definition;
}

export function commandName(command: Pick<AnyCommandDefinition, "path">): string {
  return command.path.join(" ");
}

export function commandSupportsDryRun(
  command: Pick<AnyCommandDefinition, "effect" | "supportsDryRun">,
): boolean {
  return command.supportsDryRun ?? command.effect !== "read";
}

export function validateCommandDefinition(command: AnyCommandDefinition): string[] {
  const errors: string[] = [];
  const label = command.path.length > 0 ? commandName(command) : "<unnamed>";

  if (command.path.length === 0 || command.path.some((segment) => segment.trim() === "")) {
    errors.push(`${label}: path must contain at least one non-empty segment.`);
  }
  if (command.summary.trim() === "") {
    errors.push(`${label}: missing summary.`);
  }
  if (command.description.trim() === "") {
    errors.push(`${label}: missing description.`);
  }
  if (command.examples.length === 0) {
    errors.push(`${label}: must include at least one example.`);
  }
  for (const [index, example] of command.examples.entries()) {
    if (example.command.trim() === "" || example.description.trim() === "") {
      errors.push(`${label}: example ${index + 1} must have both command and description.`);
    }
  }
  if (!["read", "write", "destructive"].includes(command.effect)) {
    errors.push(`${label}: invalid effect "${String(command.effect)}".`);
  }
  if (typeof command.idempotent !== "boolean") {
    errors.push(`${label}: missing idempotent boolean.`);
  }
  if (!command.input || typeof command.input.safeParse !== "function") {
    errors.push(`${label}: missing input Zod schema.`);
  }
  if (!command.output || typeof command.output.safeParse !== "function") {
    errors.push(`${label}: missing output Zod schema.`);
  }

  return errors;
}

export function validateRegistry(commands: readonly AnyCommandDefinition[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();

  for (const command of commands) {
    errors.push(...validateCommandDefinition(command));
    const name = commandName(command);
    if (seen.has(name)) {
      errors.push(`${name}: duplicate command path.`);
    }
    seen.add(name);
  }

  return errors;
}
