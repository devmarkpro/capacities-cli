import { listObjectsResponseSchema } from "@capacities/api";
import { z } from "zod";
import { CliError } from "./errors";
import { selectFields } from "./fields";
import type { Output } from "./output";
import { formatShellCommand } from "./shell-quote";

export interface PaginatedResult<Item> {
  readonly items: Item[];
  readonly nextCursor: string | null;
}

export type ApiListPage<Item> = Omit<z.output<typeof listObjectsResponseSchema>, "results"> & {
  readonly results: Item[];
};

/** Builds the canonical `{ items, nextCursor }` paginated output schema for a given item schema. */
export function paginatedListSchema<ItemSchema extends z.ZodType>(itemSchema: ItemSchema) {
  return z.object({
    items: z.array(itemSchema),
    nextCursor: listObjectsResponseSchema.shape.nextCursor,
  });
}

/**
 * Maps a validated Capacities `{ results, nextCursor, hasMore }` response to the CLI's
 * `{ items, nextCursor }` contract (forcing `nextCursor: null` when `hasMore` is false).
 * When a schema-mismatch payload is received, passes the raw response through unchanged per the
 * `cli-output` spec.
 */
export function mapApiListPage<Item>(
  raw: ApiListPage<Item>,
  responseSchema: z.ZodType<ApiListPage<Item>>,
): PaginatedResult<Item> {
  const parsed = responseSchema.safeParse(raw);
  if (!parsed.success) {
    return raw as unknown as PaginatedResult<Item>;
  }
  const page = parsed.data;
  return {
    items: page.results,
    nextCursor: page.hasMore ? page.nextCursor : null,
  };
}

export interface StreamPaginatedOptions<Item> {
  readonly initialCursor?: string | undefined;
  readonly fetchPage: (cursor: string | undefined) => Promise<ApiListPage<Item>>;
  readonly responseSchema: z.ZodType<ApiListPage<Item>>;
  readonly output: Output;
  readonly fieldPaths?: readonly string[] | undefined;
  readonly argv: readonly string[];
  readonly programName?: string;
  readonly platform?: NodeJS.Platform;
  readonly onStreamStart?: () => void;
}

/**
 * Fetches every page starting at `initialCursor`, emitting each item immediately as an NDJSON line
 * (projecting `--fields` when set). Never retries HTTP 429; if a rate-limit error occurs with a
 * known resume cursor, preserves emitted items on stdout and enriches the `CliError` with
 * `details.nextCursor` and a resume `nextSteps` command.
 */
export async function streamAllPages<Item>(options: StreamPaginatedOptions<Item>): Promise<void> {
  options.onStreamStart?.();
  const seenCursors = new Set<string>();
  let cursor = options.initialCursor;
  if (cursor !== undefined) {
    seenCursors.add(cursor);
  }

  for (;;) {
    let rawPage: ApiListPage<Item>;
    try {
      rawPage = await options.fetchPage(cursor);
    } catch (error) {
      if (error instanceof CliError && error.code === "rate_limited" && cursor !== undefined) {
        throw enrichRateLimitErrorWithCursor(
          error,
          cursor,
          options.argv,
          options.programName,
          options.platform,
        );
      }
      throw error;
    }

    const parsed = options.responseSchema.safeParse(rawPage);
    if (!parsed.success) {
      throw new CliError(
        "api_error",
        "Capacities API returned a paginated response that does not match the expected schema.",
        {
          hint: "Run without --all to inspect the raw response.",
        },
      );
    }

    const page = parsed.data;
    for (const item of page.results) {
      const projected =
        options.fieldPaths !== undefined ? selectFields(item, options.fieldPaths) : item;
      options.output.item(projected);
    }

    if (!page.hasMore) {
      return;
    }

    if (typeof page.nextCursor !== "string" || page.nextCursor === "") {
      throw new CliError(
        "api_error",
        "Capacities API indicated more pages exist (hasMore: true) without providing a valid nextCursor.",
        {
          hint: "Run without --all to inspect the page response.",
          details: { hasMore: true, nextCursor: page.nextCursor },
        },
      );
    }

    if (seenCursors.has(page.nextCursor)) {
      throw new CliError(
        "api_error",
        `Pagination cursor "${page.nextCursor}" was repeated by the API; stopping to avoid an infinite loop.`,
        {
          details: { nextCursor: page.nextCursor },
        },
      );
    }

    seenCursors.add(page.nextCursor);
    cursor = page.nextCursor;
  }
}

/** Replaces any existing `--cursor` option (or appends one before `--`) so callers can resume. */
export function buildArgvWithCursor(argv: readonly string[], cursor: string): string[] {
  const separatorIndex = argv.indexOf("--");
  const optionRegion = separatorIndex === -1 ? argv : argv.slice(0, separatorIndex);
  const tail = separatorIndex === -1 ? [] : argv.slice(separatorIndex);

  const cleaned: string[] = [];
  for (let index = 0; index < optionRegion.length; index++) {
    const token = optionRegion[index];
    if (token === undefined) continue;
    if (token === "--cursor") {
      index += 1;
      continue;
    }
    if (token.startsWith("--cursor=")) {
      continue;
    }
    cleaned.push(token);
  }

  return [...cleaned, "--cursor", cursor, ...tail];
}

function enrichRateLimitErrorWithCursor(
  error: CliError,
  nextCursor: string,
  argv: readonly string[],
  programName = "capacities",
  platform: NodeJS.Platform = process.platform,
): CliError {
  const resumeArgv = buildArgvWithCursor(argv, nextCursor);
  const resumeCommand = formatShellCommand(programName, resumeArgv, platform);
  const retryAfter =
    typeof error.details?.retryAfterSeconds === "number"
      ? `Wait ${error.details.retryAfterSeconds} seconds, then resume`
      : "Wait before resuming";

  return new CliError("rate_limited", error.message, {
    hint: `${retryAfter} with --cursor ${nextCursor}.`,
    details: {
      ...error.details,
      nextCursor,
      argv: [programName, ...resumeArgv],
      shell: platform === "win32" ? "powershell" : "posix",
    },
    nextSteps: [
      {
        command: resumeCommand,
        description: "Resume pagination from the failed page cursor.",
      },
    ],
    cause: error,
  });
}
