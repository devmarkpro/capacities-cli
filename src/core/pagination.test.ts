import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { CliError } from "./errors";
import { ExitCode } from "./exit-codes";
import { Output } from "./output";
import {
  type ApiListPage,
  buildArgvWithCursor,
  mapApiListPage,
  streamAllPages,
} from "./pagination";
import { createStyle } from "./style";

const testItemSchema = z.object({
  id: z.string(),
  structureId: z.string(),
  title: z.string(),
});

const testPageSchema = z.object({
  results: z.array(testItemSchema),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
});

type TestItem = z.output<typeof testItemSchema>;

function createBufferOutput() {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const style = createStyle(false);
  const output = new Output(
    "json",
    { isTTY: false, write: (text) => stdoutChunks.push(text) },
    { isTTY: false, write: (text) => stderrChunks.push(text) },
    style,
    style,
  );
  return {
    output,
    stdout: () => stdoutChunks.join(""),
    stderr: () => stderrChunks.join(""),
  };
}

describe("mapApiListPage", () => {
  test("maps { results, nextCursor, hasMore: true } to { items, nextCursor }", () => {
    const cursor = "00000000-0000-4000-8000-000000000002";
    expect(
      mapApiListPage<TestItem>(
        {
          results: [{ id: "1", structureId: "RootPage", title: "Alpha" }],
          nextCursor: cursor,
          hasMore: true,
        },
        testPageSchema,
      ),
    ).toEqual({
      items: [{ id: "1", structureId: "RootPage", title: "Alpha" }],
      nextCursor: cursor,
    });
  });

  test("forces nextCursor to null when hasMore is false", () => {
    expect(
      mapApiListPage<TestItem>(
        {
          results: [{ id: "1", structureId: "RootPage", title: "Alpha" }],
          nextCursor: "00000000-0000-4000-8000-000000000002",
          hasMore: false,
        },
        testPageSchema,
      ),
    ).toEqual({
      items: [{ id: "1", structureId: "RootPage", title: "Alpha" }],
      nextCursor: null,
    });
  });

  test("passes malformed raw payloads through unchanged even when results is an array", () => {
    const rawWithoutResults = { unexpected: true } as unknown as ApiListPage<TestItem>;
    expect(mapApiListPage(rawWithoutResults, testPageSchema)).toBe(
      rawWithoutResults as unknown as ReturnType<typeof mapApiListPage<TestItem>>,
    );

    const rawWithPartialResults = {
      results: [{ id: "1", structureId: "RootPage", title: "Alpha" }],
      extraField: "preserve-me",
    } as unknown as ApiListPage<TestItem>;
    expect(mapApiListPage(rawWithPartialResults, testPageSchema)).toBe(
      rawWithPartialResults as unknown as ReturnType<typeof mapApiListPage<TestItem>>,
    );
  });
});

describe("buildArgvWithCursor", () => {
  test("appends --cursor when absent and replaces existing --cursor forms", () => {
    expect(buildArgvWithCursor(["objects", "structure", "RootPage", "--all"], "cur-1")).toEqual([
      "objects",
      "structure",
      "RootPage",
      "--all",
      "--cursor",
      "cur-1",
    ]);

    expect(
      buildArgvWithCursor(["objects", "structure", "RootPage", "--cursor", "old", "--all"], "new"),
    ).toEqual(["objects", "structure", "RootPage", "--all", "--cursor", "new"]);

    expect(
      buildArgvWithCursor(["objects", "structure", "--cursor=old", "--", "RootPage"], "new"),
    ).toEqual(["objects", "structure", "--cursor", "new", "--", "RootPage"]);
  });
});

describe("streamAllPages", () => {
  test("streams multiple pages as NDJSON lines and projects --fields per item", async () => {
    const { output, stdout } = createBufferOutput();
    const cursorsRequested: Array<string | undefined> = [];
    const pages: Record<string, ApiListPage<TestItem>> = {
      first: {
        results: [
          { id: "1", structureId: "RootPage", title: "One" },
          { id: "2", structureId: "RootPage", title: "Two" },
        ],
        nextCursor: "c1",
        hasMore: true,
      },
      c1: {
        results: [{ id: "3", structureId: "RootPage", title: "Three" }],
        nextCursor: null,
        hasMore: false,
      },
    };

    let started = false;
    await streamAllPages({
      output,
      responseSchema: testPageSchema,
      fieldPaths: ["id", "title"],
      argv: ["objects", "structure", "RootPage", "--all"],
      onStreamStart: () => {
        started = true;
      },
      fetchPage: async (cursor) => {
        cursorsRequested.push(cursor);
        const page = pages[cursor ?? "first"];
        if (page === undefined) throw new Error(`unexpected cursor ${String(cursor)}`);
        return page;
      },
    });

    expect(started).toBeTrue();
    expect(cursorsRequested).toEqual([undefined, "c1"]);
    const lines = stdout()
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(lines).toEqual([
      { id: "1", title: "One" },
      { id: "2", title: "Two" },
      { id: "3", title: "Three" },
    ]);
  });

  test("preserves emitted NDJSON items and enriches mid-stream HTTP 429 with details.nextCursor without retrying", async () => {
    const { output, stdout } = createBufferOutput();
    let page2Calls = 0;

    let caught: unknown;
    try {
      await streamAllPages<TestItem>({
        output,
        responseSchema: testPageSchema,
        argv: ["objects", "structure", "RootPage", "--all"],
        platform: "linux",
        fetchPage: async (cursor) => {
          if (cursor === undefined) {
            return {
              results: [{ id: "1", structureId: "RootPage", title: "One" }],
              nextCursor: "cursor-page-2",
              hasMore: true,
            };
          }
          page2Calls += 1;
          throw new CliError("rate_limited", "Too many requests", {
            details: { apiCode: "cap_rate_limit_exceeded", status: 429, retryAfterSeconds: 17 },
          });
        },
      });
    } catch (error) {
      caught = error;
    }

    expect(page2Calls).toBe(1);
    expect(stdout()).toBe('{"id":"1","structureId":"RootPage","title":"One"}\n');
    expect(caught).toBeInstanceOf(CliError);
    const cliError = caught as CliError;
    expect(cliError.code).toBe("rate_limited");
    expect(cliError.exitCode).toBe(ExitCode.RateLimited);
    expect(cliError.retryable).toBeTrue();
    expect(cliError.details?.retryAfterSeconds).toBe(17);
    expect(cliError.details?.nextCursor).toBe("cursor-page-2");
    expect(cliError.nextSteps?.[0]?.command).toBe(
      "capacities objects structure RootPage --all --cursor cursor-page-2",
    );
  });

  test("fails with api_error and preserves emitted items when hasMore is true with nextCursor null", async () => {
    const { output, stdout } = createBufferOutput();

    let caught: unknown;
    try {
      await streamAllPages<TestItem>({
        output,
        responseSchema: testPageSchema,
        argv: ["objects", "structure", "RootPage", "--all"],
        fetchPage: async () => ({
          results: [{ id: "1", structureId: "RootPage", title: "Partial" }],
          nextCursor: null,
          hasMore: true,
        }),
      });
    } catch (error) {
      caught = error;
    }

    expect(stdout()).toBe('{"id":"1","structureId":"RootPage","title":"Partial"}\n');
    expect(caught).toBeInstanceOf(CliError);
    const cliError = caught as CliError;
    expect(cliError.code).toBe("api_error");
    expect(cliError.exitCode).toBe(ExitCode.General);
  });

  test("aborts if the API repeats a cursor with hasMore=true", async () => {
    const { output } = createBufferOutput();
    let calls = 0;

    let caught: unknown;
    try {
      await streamAllPages<TestItem>({
        output,
        responseSchema: testPageSchema,
        argv: ["objects", "structure", "RootPage", "--all"],
        fetchPage: async () => {
          calls += 1;
          return {
            results: [{ id: String(calls), structureId: "RootPage", title: "Loop" }],
            nextCursor: "same-cursor",
            hasMore: true,
          };
        },
      });
    } catch (error) {
      caught = error;
    }

    expect(calls).toBe(2);
    expect(caught).toBeInstanceOf(CliError);
    expect((caught as CliError).code).toBe("api_error");
  });
});
