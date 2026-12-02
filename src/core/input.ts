import { z } from "zod";
import { CliError } from "./errors";
import type { InputStream } from "./io";

export type ReadFile = (path: string) => Promise<string>;

/**
 * Reads the `--data` option: inline JSON, `@path` for a file, or `-` for standard input.
 * The value is the exact Capacities API request body, so agents can send any payload the API
 * accepts without waiting for a convenience flag.
 */
export async function readDataOption(
  value: string,
  stdin: InputStream,
  readFile: ReadFile,
): Promise<unknown> {
  const { source, text } = await readDataText(value, stdin, readFile);
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new CliError("invalid_input", `--data from ${source} is not valid JSON.`, {
      hint: 'Pass a JSON object, for example --data \'{"title":"Hello"}\'.',
      details: { option: "--data", source, reason: (error as Error).message },
    });
  }
}

/**
 * Reads UTF-8 text from a file path or standard input when `pathOrDash` is `"-"`.
 * Throws `invalid_input` (exit code 2) if the file cannot be read.
 */
export function readFileOrStdin(
  pathOrDash: string,
  stdin: InputStream,
  readFile: ReadFile,
  optionName: string,
): Promise<string> {
  if (pathOrDash === "-") {
    return stdin.readAll();
  }
  return readTextFile(pathOrDash, readFile, optionName);
}

async function readTextFile(path: string, readFile: ReadFile, optionName: string): Promise<string> {
  try {
    return await readFile(path);
  } catch (error) {
    throw new CliError("invalid_input", `Cannot read ${optionName} file "${path}".`, {
      hint: "Check that the file exists and is readable.",
      details: {
        option: optionName,
        path,
        reason: error instanceof Error ? error.message : String(error),
      },
    });
  }
}

async function readDataText(value: string, stdin: InputStream, readFile: ReadFile) {
  if (value === "-") {
    return {
      source: "standard input",
      text: await stdin.readAll(),
    };
  }
  if (value.startsWith("@")) {
    const path = value.slice(1);
    return {
      source: `file ${path}`,
      text: await readTextFile(path, readFile, "--data"),
    };
  }
  return { source: "the command line", text: value };
}

/**
 * Combines a `--data` body with values from convenience flags. A field set in both places is a
 * usage error, because silently preferring one of them would hide a mistake from the caller.
 */
export function mergeBody(
  body: unknown,
  flagValues: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new CliError("invalid_input", "--data must be a JSON object.", {
      details: { option: "--data" },
    });
  }
  const merged: Record<string, unknown> = { ...body };
  for (const [field, value] of Object.entries(flagValues)) {
    if (value === undefined) {
      continue;
    }
    if (Object.hasOwn(merged, field)) {
      throw new CliError(
        "usage_error",
        `The "${field}" field is set both by a flag and by --data.`,
        {
          hint: `Set "${field}" in one place only.`,
          details: { field },
        },
      );
    }
    merged[field] = value;
  }
  return merged;
}

export interface InputIssue {
  readonly path: string;
  readonly message: string;
}

/** Validates input against a command's schema, so invalid input never reaches the API. */
export function validateInput<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
): z.output<Schema> {
  const result = schema.safeParse(value);
  if (result.success) {
    return result.data;
  }
  const issues: InputIssue[] = result.error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    message: issue.message,
  }));
  const summary = issues
    .map((issue) => (issue.path === "" ? issue.message : `${issue.path}: ${issue.message}`))
    .join("; ");
  throw new CliError("invalid_input", `Invalid input: ${summary}`, {
    hint: "Fix the listed fields. `capacities schema <command>` shows the expected input.",
    details: { issues },
  });
}

/*
 * Characters that are never part of a Capacities identifier but can change how a request is
 * routed or hide what an agent actually sent: control and format characters, whitespace, URL
 * delimiters and path separators.
 */
const UNSAFE_CHARACTERS =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
  /[\u0000-\u001F\u007F-\u009F\s?#%/\\\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/u;

export function findUnsafeIdentifierProblem(value: string): string | undefined {
  if (value.includes("..")) {
    return 'must not contain ".."';
  }
  const match = UNSAFE_CHARACTERS.exec(value);
  if (match !== null) {
    const codePoint = match[0].codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0");
    return `must not contain the character U+${codePoint}`;
  }
  return undefined;
}

/**
 * An identifier schema that rejects unsafe characters before checking the expected format,
 * such as a UUID. Hardening runs first so the error names the actual problem.
 */
export function identifier<Format extends z.ZodType<string, string>>(format: Format) {
  return z
    .string()
    .superRefine((value, context) => {
      const problem = findUnsafeIdentifierProblem(value);
      if (problem !== undefined) {
        context.addIssue({ code: "custom", message: `Identifier ${problem}.`, abort: true });
      }
    })
    .pipe(format);
}
