import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExitCode } from "../../src/core/exit-codes";
import {
  APPENDED_BLOCKS_OBJECT_FIXTURE,
  DELETED_BLOCK_OBJECT_FIXTURE,
  OBJECT_FIXTURE,
  UPDATED_BLOCK_OBJECT_FIXTURE,
} from "../fixtures/api";
import { type FakeCapacitiesServer, startFakeCapacitiesServer } from "./fake-server";
import { type CliRunOptions, runCliSubprocess } from "./runner";

const OBJECT_ID = OBJECT_FIXTURE.id;
const BLOCK_ID = "0742d198-776c-4329-8524-9f320908d425";
const SAMPLE_TEXT_BLOCK = {
  type: "TextBlock",
  tokens: [{ type: "TextToken", text: "New paragraph", style: {} }],
  hierarchy: { key: "Base", val: 0 },
};

const servers: FakeCapacitiesServer[] = [];
const tempDirs: string[] = [];

function startServer(options?: Parameters<typeof startFakeCapacitiesServer>[0]) {
  const server = startFakeCapacitiesServer(options);
  servers.push(server);
  return server;
}

function createTempFile(filename: string, content: string): string {
  const dir = mkdtempSync(join(tmpdir(), "capacities-blocks-e2e-"));
  tempDirs.push(dir);
  const filePath = join(dir, filename);
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

afterEach(() => {
  while (servers.length > 0) {
    servers.pop()?.stop();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("blocks append (subprocess e2e)", () => {
  test("appends literal Markdown (including leading '@') with positional object ID", async () => {
    const server = startServer();
    const literalMarkdown = "@mention - literal line\n\nSecond line";
    const result = await runCliSubprocess({
      argv: ["blocks", "append", OBJECT_ID, "--markdown", literalMarkdown],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({
      changed: true,
      ...APPENDED_BLOCKS_OBJECT_FIXTURE,
    });
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.method).toBe("POST");
    expect(server.requests[0]?.pathname).toBe("/blocks/append");
    expect(JSON.parse(server.requests[0]?.body ?? "{}")).toEqual({
      id: OBJECT_ID,
      markdown: literalMarkdown,
    });
  });

  test("appends Markdown from UTF-8 --file <path> and piped --file -", async () => {
    const server = startServer();
    const mdContent = "## Section\n\nFrom file\n";
    const mdPath = createTempFile("append.md", mdContent);

    const fromFile = await runCliSubprocess({
      argv: ["blocks", "append", OBJECT_ID, "--file", mdPath],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(fromFile.exitCode).toBe(ExitCode.Success);
    expect(fromFile.stderr).toBe("");
    expect(JSON.parse(server.requests[0]?.body ?? "{}")).toEqual({
      id: OBJECT_ID,
      markdown: mdContent,
    });

    const stdinMarkdown = "- From stdin\n";
    const fromStdin = await runCliSubprocess({
      argv: ["blocks", "append", OBJECT_ID, "--file", "-"],
      stdin: stdinMarkdown,
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(fromStdin.exitCode).toBe(ExitCode.Success);
    expect(fromStdin.stderr).toBe("");
    expect(JSON.parse(server.requests[1]?.body ?? "{}")).toEqual({
      id: OBJECT_ID,
      markdown: stdinMarkdown,
    });
  });

  test("supports positioning flags, --property-id, --parent-block-id, and --data (inline, @file, -)", async () => {
    const server = startServer();
    const fullPayload = {
      id: OBJECT_ID,
      position: { type: "end" },
      blocks: [SAMPLE_TEXT_BLOCK],
    };
    const jsonFile = createTempFile("append.json", JSON.stringify(fullPayload));

    const withStartAndParent = await runCliSubprocess({
      argv: [
        "blocks",
        "append",
        OBJECT_ID,
        "--property-id",
        "notes",
        "--parent-block-id",
        BLOCK_ID,
        "--position",
        "start",
        "--data",
        JSON.stringify({ blocks: [SAMPLE_TEXT_BLOCK] }),
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(withStartAndParent.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(server.requests[0]?.body ?? "{}")).toEqual({
      id: OBJECT_ID,
      propertyId: "notes",
      parentBlockId: BLOCK_ID,
      position: { type: "start" },
      blocks: [SAMPLE_TEXT_BLOCK],
    });

    const withAfterBlock = await runCliSubprocess({
      argv: ["blocks", "append", OBJECT_ID, "--after-block", BLOCK_ID, "--markdown", "Follow-up"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(withAfterBlock.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(server.requests[1]?.body ?? "{}")).toEqual({
      id: OBJECT_ID,
      position: { type: "after_block", after_block: { id: BLOCK_ID } },
      markdown: "Follow-up",
    });

    const withExplicitAfterBlock = await runCliSubprocess({
      argv: [
        "blocks",
        "append",
        OBJECT_ID,
        "--position",
        "after_block",
        "--after-block",
        BLOCK_ID,
        "--markdown",
        "Explicit",
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(withExplicitAfterBlock.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(server.requests[2]?.body ?? "{}")).toEqual({
      id: OBJECT_ID,
      position: { type: "after_block", after_block: { id: BLOCK_ID } },
      markdown: "Explicit",
    });

    const fromAtFile = await runCliSubprocess({
      argv: ["blocks", "append", "--data", `@${jsonFile}`, "--pretty"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(fromAtFile.exitCode).toBe(ExitCode.Success);
    expect(fromAtFile.stderr).toBe("");
    expect(fromAtFile.stdout).toContain("Appended blocks to object");
    expect(fromAtFile.stdout).toContain(OBJECT_ID);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: verify no ANSI escape sequences
    expect(fromAtFile.stdout).not.toMatch(/\u001b\[/);

    const fromStdinData = await runCliSubprocess({
      argv: ["blocks", "append", "--data", "-", "--fields", "changed,id"],
      stdin: JSON.stringify(fullPayload),
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(fromStdinData.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(fromStdinData.stdout)).toEqual({
      changed: true,
      id: APPENDED_BLOCKS_OBJECT_FIXTURE.id,
    });
    expect(server.requests).toHaveLength(5);
  });

  test("rejects blocks/markdown mutual exclusion, invalid --position, unsafe IDs, and unreadable --file locally", async () => {
    const server = startServer();

    const invalidCases: Array<{
      argv: string[];
      stdin?: CliRunOptions["stdin"];
      expectedCode: string;
      expectedSubstring?: string;
    }> = [
      {
        argv: [
          "blocks",
          "append",
          OBJECT_ID,
          "--markdown",
          "Hello",
          "--data",
          '{"blocks":[{"type":"HorizontalLineBlock"}]}',
        ],
        expectedCode: "invalid_input",
        expectedSubstring: "blocks",
      },
      {
        argv: [
          "blocks",
          "append",
          OBJECT_ID,
          "--data",
          '{"blocks":[{"type":"HorizontalLineBlock"}]}',
          "--file",
          "-",
        ],
        stdin: "open-idle",
        expectedCode: "invalid_input",
        expectedSubstring: "blocks",
      },
      {
        argv: ["blocks", "append", OBJECT_ID],
        expectedCode: "invalid_input",
        expectedSubstring: "blocks",
      },
      {
        argv: ["blocks", "append", OBJECT_ID, "--position", "middle", "--markdown", "Hi"],
        expectedCode: "invalid_input",
        expectedSubstring: "after_block",
      },
      {
        argv: ["blocks", "append", "../bad", "--markdown", "Hi"],
        expectedCode: "invalid_input",
      },
      {
        argv: ["blocks", "append", `${OBJECT_ID}\u200b`, "--markdown", "Hi"],
        expectedCode: "invalid_input",
      },
      {
        argv: ["blocks", "append", OBJECT_ID, "--property-id", "bad/id", "--markdown", "Hi"],
        expectedCode: "invalid_input",
      },
      {
        argv: ["blocks", "append", OBJECT_ID, "--parent-block-id", "../parent", "--markdown", "Hi"],
        expectedCode: "invalid_input",
      },
      {
        argv: ["blocks", "append", OBJECT_ID, "--after-block", "../sib", "--markdown", "Hi"],
        expectedCode: "invalid_input",
      },
      {
        argv: [
          "blocks",
          "append",
          OBJECT_ID,
          "--file",
          join(tmpdir(), "definitely-missing-blocks-append.md"),
        ],
        expectedCode: "invalid_input",
      },
      {
        argv: ["blocks", "append", OBJECT_ID, "--markdown", "Hi", "--fields", "unknownField"],
        expectedCode: "usage_error",
      },
    ];

    for (const testCase of invalidCases) {
      const result = await runCliSubprocess({
        argv: testCase.argv,
        ...(testCase.stdin !== undefined && { stdin: testCase.stdin }),
        env: {
          CAPACITIES_API_URL: server.url,
          CAPACITIES_API_TOKEN: server.validToken,
        },
      });
      expect(result.exitCode).toBe(ExitCode.Usage);
      expect(result.stdout).toBe("");
      const parsed = JSON.parse(result.stderr);
      expect(parsed.error.code).toBe(testCase.expectedCode);
      if (testCase.expectedSubstring !== undefined) {
        expect(parsed.error.message).toContain(testCase.expectedSubstring);
      }
    }
    expect(server.requests).toHaveLength(0);
  });

  test("rejects conflicting flags, --data collisions, and double-stdin locally", async () => {
    const server = startServer();
    const mdPath = createTempFile("conflict.md", "# Conflict");

    const conflictCases: Array<{
      argv: string[];
      stdin?: CliRunOptions["stdin"];
      expectedField?: string;
    }> = [
      {
        argv: ["blocks", "append", OBJECT_ID, "--markdown", "A", "--file", mdPath],
        expectedField: "markdown",
      },
      {
        argv: ["blocks", "append", "--data", "-", "--file", "-"],
        stdin: "open-idle",
      },
      {
        argv: [
          "blocks",
          "append",
          OBJECT_ID,
          "--position",
          "start",
          "--after-block",
          BLOCK_ID,
          "--markdown",
          "A",
        ],
        expectedField: "position",
      },
      {
        argv: ["blocks", "append", OBJECT_ID, "--position", "after_block", "--markdown", "A"],
        expectedField: "--after-block",
      },
      {
        argv: ["blocks", "append", OBJECT_ID, "--data", `{"id":"${OBJECT_ID}","markdown":"A"}`],
        expectedField: "id",
      },
      {
        argv: [
          "blocks",
          "append",
          OBJECT_ID,
          "--property-id",
          "notes",
          "--data",
          '{"propertyId":"other","markdown":"A"}',
        ],
        expectedField: "propertyId",
      },
      {
        argv: [
          "blocks",
          "append",
          OBJECT_ID,
          "--parent-block-id",
          BLOCK_ID,
          "--data",
          `{"parentBlockId":"${BLOCK_ID}","markdown":"A"}`,
        ],
        expectedField: "parentBlockId",
      },
      {
        argv: [
          "blocks",
          "append",
          OBJECT_ID,
          "--position",
          "end",
          "--data",
          '{"position":{"type":"start"},"markdown":"A"}',
        ],
        expectedField: "position",
      },
      {
        argv: [
          "blocks",
          "append",
          OBJECT_ID,
          "--after-block",
          BLOCK_ID,
          "--data",
          '{"position":{"type":"start"},"markdown":"A"}',
        ],
        expectedField: "position",
      },
      {
        argv: ["blocks", "append", OBJECT_ID, "--markdown", "A", "--data", '{"markdown":"B"}'],
        expectedField: "markdown",
      },
      {
        argv: ["blocks", "append", OBJECT_ID, "--file", mdPath, "--data", '{"markdown":"B"}'],
        expectedField: "markdown",
      },
    ];

    for (const testCase of conflictCases) {
      const result = await runCliSubprocess({
        argv: testCase.argv,
        ...(testCase.stdin !== undefined && { stdin: testCase.stdin }),
        env: {
          CAPACITIES_API_URL: server.url,
          CAPACITIES_API_TOKEN: server.validToken,
        },
      });
      expect(result.exitCode).toBe(ExitCode.Usage);
      expect(result.stdout).toBe("");
      const parsed = JSON.parse(result.stderr);
      expect(parsed.error.code).toBe("usage_error");
      if (testCase.expectedField !== undefined) {
        expect(parsed.error.message).toContain(testCase.expectedField);
      }
    }
    expect(server.requests).toHaveLength(0);
  });

  test("supports offline --dry-run, HTTP 404/401/429 error mapping, schema mismatch, and help/schema notes", async () => {
    const dryRunServer = startServer();
    const dryRun = await runCliSubprocess({
      argv: ["blocks", "append", OBJECT_ID, "--markdown", "Preview", "--dry-run"],
      env: { CAPACITIES_API_URL: dryRunServer.url },
    });
    expect(dryRun.exitCode).toBe(ExitCode.Success);
    expect(dryRun.stderr).toBe("");
    expect(dryRunServer.requests).toHaveLength(0);
    const preview = JSON.parse(dryRun.stdout);
    expect(preview.dryRun).toBeTrue();
    expect(preview.request.method).toBe("POST");
    expect(preview.request.url).toBe(`${dryRunServer.url}/blocks/append`);
    expect(preview.request.headers.Authorization).toBe("Bearer ***");
    expect(preview.request.body).toEqual({ id: OBJECT_ID, markdown: "Preview" });

    const help = await runCliSubprocess({ argv: ["blocks", "append", "--help"] });
    expect(help.exitCode).toBe(ExitCode.Success);
    expect(help.stdout).toContain("whiteboard");
    expect(help.stdout).toContain("after_block");

    const notFoundServer = startServer({
      handler: (_req, url) =>
        url.pathname === "/blocks/append"
          ? Response.json({ code: "cap_not_found", message: "Object not found." }, { status: 404 })
          : undefined,
    });
    const notFound = await runCliSubprocess({
      argv: ["blocks", "append", OBJECT_ID, "--markdown", "Hi"],
      env: {
        CAPACITIES_API_URL: notFoundServer.url,
        CAPACITIES_API_TOKEN: notFoundServer.validToken,
      },
    });
    expect(notFound.exitCode).toBe(ExitCode.NotFound);
    expect(notFound.stdout).toBe("");
    expect(JSON.parse(notFound.stderr).error.code).toBe("not_found");

    const authServer = startServer();
    const unauthorized = await runCliSubprocess({
      argv: ["blocks", "append", OBJECT_ID, "--markdown", "Hi"],
      env: {
        CAPACITIES_API_URL: authServer.url,
        CAPACITIES_API_TOKEN: "cap-api-secret-blocks-token",
      },
    });
    expect(unauthorized.exitCode).toBe(ExitCode.Auth);
    expect(unauthorized.stdout).toBe("");
    expect(unauthorized.stderr).not.toContain("secret-blocks-token");
    expect(JSON.parse(unauthorized.stderr).error.code).toBe("not_authenticated");

    const rateServer = startServer({
      handler: (_req, url) =>
        url.pathname === "/blocks/append"
          ? Response.json(
              { code: "cap_rate_limit_exceeded", message: "Too many block requests." },
              { status: 429, headers: { RateLimit: "limit=30, remaining=0, reset=27" } },
            )
          : undefined,
    });
    const rateLimited = await runCliSubprocess({
      argv: ["blocks", "append", OBJECT_ID, "--markdown", "Hi"],
      env: { CAPACITIES_API_URL: rateServer.url, CAPACITIES_API_TOKEN: rateServer.validToken },
    });
    expect(rateLimited.exitCode).toBe(ExitCode.RateLimited);
    expect(rateLimited.stdout).toBe("");
    expect(rateServer.requests).toHaveLength(1);
    const rateErr = JSON.parse(rateLimited.stderr).error;
    expect(rateErr.code).toBe("rate_limited");
    expect(rateErr.retryable).toBeTrue();
    expect(rateErr.details.retryAfterSeconds).toBe(27);

    const mismatchObjServer = startServer({
      appendedBlocksObject: { id: "not-a-uuid", changed: false, futureField: 1 },
    });
    const mismatchObj = await runCliSubprocess({
      argv: ["blocks", "append", OBJECT_ID, "--markdown", "Mismatch"],
      env: {
        CAPACITIES_API_URL: mismatchObjServer.url,
        CAPACITIES_API_TOKEN: mismatchObjServer.validToken,
      },
    });
    expect(mismatchObj.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(mismatchObj.stderr).warning.code).toBe("response_schema_mismatch");
    expect(JSON.parse(mismatchObj.stdout)).toEqual({
      id: "not-a-uuid",
      changed: true,
      futureField: 1,
    });

    const mismatchNullServer = startServer({ appendedBlocksObject: null });
    const mismatchNull = await runCliSubprocess({
      argv: ["blocks", "append", OBJECT_ID, "--markdown", "Null"],
      env: {
        CAPACITIES_API_URL: mismatchNullServer.url,
        CAPACITIES_API_TOKEN: mismatchNullServer.validToken,
      },
    });
    expect(mismatchNull.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(mismatchNull.stderr).warning.code).toBe("response_schema_mismatch");
    expect(JSON.parse(mismatchNull.stdout)).toEqual({ changed: true, data: null });

    const mismatchPretty = await runCliSubprocess({
      argv: ["blocks", "append", OBJECT_ID, "--markdown", "Mismatch Pretty", "--pretty"],
      env: {
        CAPACITIES_API_URL: mismatchObjServer.url,
        CAPACITIES_API_TOKEN: mismatchObjServer.validToken,
      },
    });
    expect(mismatchPretty.exitCode).toBe(ExitCode.Success);
    expect(mismatchPretty.stderr).toContain("Warning:");
    expect(JSON.parse(mismatchPretty.stdout)).toEqual({
      id: "not-a-uuid",
      changed: true,
      futureField: 1,
    });
  });
});

describe("blocks daily-note-append (subprocess e2e)", () => {
  test("handles empty 200 OK cleanly across --markdown, --date/--no-timestamp/--file, and --data", async () => {
    const server = startServer();
    const dailyPath = createTempFile("daily.md", "- Standup note\n");
    const blocksPayload = { blocks: [SAMPLE_TEXT_BLOCK] };
    const jsonPath = createTempFile("daily.json", JSON.stringify(blocksPayload));

    const defaultRun = await runCliSubprocess({
      argv: ["blocks", "daily-note-append", "--markdown", "Daily standup notes"],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });
    expect(defaultRun.exitCode).toBe(ExitCode.Success);
    expect(defaultRun.stderr).toBe("");
    expect(JSON.parse(defaultRun.stdout)).toEqual({
      changed: true,
      queued: true,
      date: null,
      noTimeStamp: false,
    });
    expect(server.requests[0]?.method).toBe("POST");
    expect(server.requests[0]?.pathname).toBe("/blocks/daily-note/append");
    expect(JSON.parse(server.requests[0]?.body ?? "{}")).toEqual({
      markdown: "Daily standup notes",
    });

    const datedRun = await runCliSubprocess({
      argv: [
        "blocks",
        "daily-note-append",
        "--date",
        "2026-04-01T00:00:00.000Z",
        "--no-timestamp",
        "--file",
        dailyPath,
      ],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });
    expect(datedRun.exitCode).toBe(ExitCode.Success);
    expect(datedRun.stderr).toBe("");
    expect(JSON.parse(datedRun.stdout)).toEqual({
      changed: true,
      queued: true,
      date: "2026-04-01T00:00:00.000Z",
      noTimeStamp: true,
    });
    expect(JSON.parse(server.requests[1]?.body ?? "{}")).toEqual({
      date: "2026-04-01T00:00:00.000Z",
      noTimeStamp: true,
      markdown: "- Standup note\n",
    });

    const stdinFileRun = await runCliSubprocess({
      argv: ["blocks", "daily-note-append", "--file", "-", "--pretty"],
      stdin: "From stdin daily note",
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });
    expect(stdinFileRun.exitCode).toBe(ExitCode.Success);
    expect(stdinFileRun.stderr).toBe("");
    expect(stdinFileRun.stdout).toContain("Queued daily note append");
    expect(stdinFileRun.stdout).toContain("today (default)");
    expect(stdinFileRun.stdout).toContain("included");
    // biome-ignore lint/suspicious/noControlCharactersInRegex: verify no ANSI escape sequences
    expect(stdinFileRun.stdout).not.toMatch(/\u001b\[/);

    const dataRun = await runCliSubprocess({
      argv: ["blocks", "daily-note-append", "--data", `@${jsonPath}`, "--fields", "changed,queued"],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });
    expect(dataRun.exitCode).toBe(ExitCode.Success);
    expect(dataRun.stderr).toBe("");
    expect(JSON.parse(dataRun.stdout)).toEqual({ changed: true, queued: true });
    expect(JSON.parse(server.requests[3]?.body ?? "{}")).toEqual(blocksPayload);
    expect(server.requests).toHaveLength(4);
  });

  test("validates mutual exclusion, flag conflicts, double-stdin, unknown --fields, --dry-run, and API errors", async () => {
    const server = startServer();
    const dailyPath = createTempFile("daily-conflict.md", "Hi");

    for (const testCase of [
      {
        argv: [
          "blocks",
          "daily-note-append",
          "--data",
          '{"blocks":[{"type":"HorizontalLineBlock"}],"markdown":"Both"}',
        ],
      },
      {
        argv: [
          "blocks",
          "daily-note-append",
          "--data",
          '{"blocks":[{"type":"HorizontalLineBlock"}]}',
          "--file",
          "-",
        ],
        stdin: "open-idle" as const,
      },
      {
        argv: ["blocks", "daily-note-append"],
      },
    ]) {
      const result = await runCliSubprocess({
        argv: testCase.argv,
        ...(testCase.stdin !== undefined && { stdin: testCase.stdin }),
        env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
      });
      expect(result.exitCode).toBe(ExitCode.Usage);
      expect(result.stdout).toBe("");
      expect(JSON.parse(result.stderr).error.code).toBe("invalid_input");
    }

    const conflicts: Array<{
      argv: string[];
      stdin?: CliRunOptions["stdin"];
      expectedField?: string;
    }> = [
      {
        argv: [
          "blocks",
          "daily-note-append",
          "--no-timestamp",
          "--data",
          '{"noTimeStamp":false,"markdown":"Hi"}',
        ],
        expectedField: "noTimeStamp",
      },
      {
        argv: [
          "blocks",
          "daily-note-append",
          "--date",
          "2026-04-01T00:00:00.000Z",
          "--data",
          '{"date":"2026-04-02T00:00:00.000Z","markdown":"Hi"}',
        ],
        expectedField: "date",
      },
      {
        argv: ["blocks", "daily-note-append", "--markdown", "A", "--file", dailyPath],
        expectedField: "markdown",
      },
      {
        argv: ["blocks", "daily-note-append", "--file", dailyPath, "--data", '{"markdown":"B"}'],
        expectedField: "markdown",
      },
      {
        argv: ["blocks", "daily-note-append", "--data", "-", "--file", "-"],
        stdin: "open-idle",
      },
      {
        argv: ["blocks", "daily-note-append", "--markdown", "Hi", "--fields", "bogus"],
      },
    ];

    for (const testCase of conflicts) {
      const result = await runCliSubprocess({
        argv: testCase.argv,
        ...(testCase.stdin !== undefined && { stdin: testCase.stdin }),
        env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
      });
      expect(result.exitCode).toBe(ExitCode.Usage);
      expect(result.stdout).toBe("");
      const parsed = JSON.parse(result.stderr);
      expect(parsed.error.code).toBe("usage_error");
      if (testCase.expectedField !== undefined) {
        expect(parsed.error.message).toContain(testCase.expectedField);
      }
    }
    expect(server.requests).toHaveLength(0);

    const dryRun = await runCliSubprocess({
      argv: ["blocks", "daily-note-append", "--markdown", "Preview", "--no-timestamp", "--dry-run"],
      env: { CAPACITIES_API_URL: server.url },
    });
    expect(dryRun.exitCode).toBe(ExitCode.Success);
    expect(dryRun.stderr).toBe("");
    expect(server.requests).toHaveLength(0);
    const preview = JSON.parse(dryRun.stdout);
    expect(preview.dryRun).toBeTrue();
    expect(preview.request.method).toBe("POST");
    expect(preview.request.url).toBe(`${server.url}/blocks/daily-note/append`);
    expect(preview.request.headers.Authorization).toBe("Bearer ***");
    expect(preview.request.body).toEqual({ markdown: "Preview", noTimeStamp: true });

    const unauthorized = await runCliSubprocess({
      argv: ["blocks", "daily-note-append", "--markdown", "Auth fail"],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: "cap-api-daily-secret-token" },
    });
    expect(unauthorized.exitCode).toBe(ExitCode.Auth);
    expect(unauthorized.stderr).not.toContain("daily-secret-token");

    const rateServer = startServer({
      handler: (_req, url) =>
        url.pathname === "/blocks/daily-note/append"
          ? Response.json(
              { code: "cap_rate_limit_exceeded", message: "Slow down." },
              { status: 429, headers: { RateLimit: "limit=30, remaining=0, reset=14" } },
            )
          : undefined,
    });
    const rateLimited = await runCliSubprocess({
      argv: ["blocks", "daily-note-append", "--markdown", "Rate"],
      env: { CAPACITIES_API_URL: rateServer.url, CAPACITIES_API_TOKEN: rateServer.validToken },
    });
    expect(rateLimited.exitCode).toBe(ExitCode.RateLimited);
    expect(rateServer.requests).toHaveLength(1);
    expect(JSON.parse(rateLimited.stderr).error.details.retryAfterSeconds).toBe(14);
  });
});

describe("blocks update (subprocess e2e)", () => {
  test("updates a block with positional IDs + --data, --text + --property-id, and raw --data only", async () => {
    const server = startServer();
    const fullPayload = {
      id: OBJECT_ID,
      blockId: BLOCK_ID,
      block: { type: "HorizontalLineBlock" },
    };
    const jsonPath = createTempFile("update-block.json", JSON.stringify(fullPayload));

    const viaData = await runCliSubprocess({
      argv: [
        "blocks",
        "update",
        OBJECT_ID,
        BLOCK_ID,
        "--data",
        JSON.stringify({ block: SAMPLE_TEXT_BLOCK }),
      ],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });
    expect(viaData.exitCode).toBe(ExitCode.Success);
    expect(viaData.stderr).toBe("");
    expect(JSON.parse(viaData.stdout)).toEqual({
      changed: true,
      ...UPDATED_BLOCK_OBJECT_FIXTURE,
    });
    expect(server.requests[0]?.method).toBe("PATCH");
    expect(server.requests[0]?.pathname).toBe("/blocks/block");
    expect(JSON.parse(server.requests[0]?.body ?? "{}")).toEqual({
      id: OBJECT_ID,
      blockId: BLOCK_ID,
      block: SAMPLE_TEXT_BLOCK,
    });

    const viaTextFlag = await runCliSubprocess({
      argv: [
        "blocks",
        "update",
        OBJECT_ID,
        BLOCK_ID,
        "--property-id",
        "notes",
        "--text",
        "Updated text",
        "--pretty",
      ],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });
    expect(viaTextFlag.exitCode).toBe(ExitCode.Success);
    expect(viaTextFlag.stderr).toBe("");
    expect(viaTextFlag.stdout).toContain("Updated block in object");
    // biome-ignore lint/suspicious/noControlCharactersInRegex: verify no ANSI escape sequences
    expect(viaTextFlag.stdout).not.toMatch(/\u001b\[/);
    expect(JSON.parse(server.requests[1]?.body ?? "{}")).toEqual({
      id: OBJECT_ID,
      blockId: BLOCK_ID,
      propertyId: "notes",
      block: {
        type: "TextBlock",
        tokens: [{ type: "TextToken", text: "Updated text", style: {} }],
        hierarchy: { key: "Base", val: 0 },
      },
    });

    const viaRawDataFile = await runCliSubprocess({
      argv: ["blocks", "update", "--data", `@${jsonPath}`, "--fields", "changed,id"],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });
    expect(viaRawDataFile.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(viaRawDataFile.stdout)).toEqual({
      changed: true,
      id: UPDATED_BLOCK_OBJECT_FIXTURE.id,
    });
    expect(JSON.parse(server.requests[2]?.body ?? "{}")).toEqual(fullPayload);
    expect(server.requests).toHaveLength(3);
  });

  test("rejects conflicts, invalid blocks, unsafe identifiers, supports --dry-run, HTTP 404, and schema mismatch", async () => {
    const server = startServer();

    for (const [argv, expectedField] of [
      [
        [
          "blocks",
          "update",
          OBJECT_ID,
          BLOCK_ID,
          "--text",
          "A",
          "--data",
          '{"block":{"type":"HorizontalLineBlock"}}',
        ],
        "block",
      ],
      [
        [
          "blocks",
          "update",
          OBJECT_ID,
          BLOCK_ID,
          "--data",
          `{"id":"${OBJECT_ID}","block":{"type":"HorizontalLineBlock"}}`,
        ],
        "id",
      ],
      [
        [
          "blocks",
          "update",
          OBJECT_ID,
          BLOCK_ID,
          "--data",
          `{"blockId":"${BLOCK_ID}","block":{"type":"HorizontalLineBlock"}}`,
        ],
        "blockId",
      ],
      [
        [
          "blocks",
          "update",
          OBJECT_ID,
          BLOCK_ID,
          "--property-id",
          "notes",
          "--data",
          '{"propertyId":"other","block":{"type":"HorizontalLineBlock"}}',
        ],
        "propertyId",
      ],
    ] as const) {
      const result = await runCliSubprocess({
        argv: [...argv],
        env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
      });
      expect(result.exitCode).toBe(ExitCode.Usage);
      expect(result.stdout).toBe("");
      const parsed = JSON.parse(result.stderr);
      expect(parsed.error.code).toBe("usage_error");
      expect(parsed.error.message).toContain(expectedField);
    }

    for (const argv of [
      ["blocks", "update", "../bad", BLOCK_ID, "--text", "Hi"],
      ["blocks", "update", OBJECT_ID, "../bad", "--text", "Hi"],
      ["blocks", "update", OBJECT_ID, BLOCK_ID, "--property-id", "bad/prop", "--text", "Hi"],
      ["blocks", "update", OBJECT_ID, BLOCK_ID, "--data", '{"block":{"type":"UnknownBlock"}}'],
      ["blocks", "update", OBJECT_ID, BLOCK_ID],
    ]) {
      const result = await runCliSubprocess({
        argv,
        env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
      });
      expect(result.exitCode).toBe(ExitCode.Usage);
      expect(result.stdout).toBe("");
      expect(JSON.parse(result.stderr).error.code).toBe("invalid_input");
    }

    const badField = await runCliSubprocess({
      argv: ["blocks", "update", OBJECT_ID, BLOCK_ID, "--text", "Hi", "--fields", "nope"],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });
    expect(badField.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(badField.stderr).error.code).toBe("usage_error");
    expect(server.requests).toHaveLength(0);

    const dryRun = await runCliSubprocess({
      argv: ["blocks", "update", OBJECT_ID, BLOCK_ID, "--text", "Preview", "--dry-run"],
      env: { CAPACITIES_API_URL: server.url },
    });
    expect(dryRun.exitCode).toBe(ExitCode.Success);
    expect(server.requests).toHaveLength(0);
    const preview = JSON.parse(dryRun.stdout);
    expect(preview.dryRun).toBeTrue();
    expect(preview.request.method).toBe("PATCH");
    expect(preview.request.url).toBe(`${server.url}/blocks/block`);
    expect(preview.request.headers.Authorization).toBe("Bearer ***");

    const notFoundServer = startServer({
      handler: (_req, url) =>
        url.pathname === "/blocks/block"
          ? Response.json({ code: "cap_not_found", message: "Block not found." }, { status: 404 })
          : undefined,
    });
    const notFound = await runCliSubprocess({
      argv: ["blocks", "update", OBJECT_ID, BLOCK_ID, "--text", "Hi"],
      env: {
        CAPACITIES_API_URL: notFoundServer.url,
        CAPACITIES_API_TOKEN: notFoundServer.validToken,
      },
    });
    expect(notFound.exitCode).toBe(ExitCode.NotFound);
    expect(JSON.parse(notFound.stderr).error.code).toBe("not_found");

    const mismatchServer = startServer({
      updatedBlockObject: ["unexpected"],
    });
    const mismatch = await runCliSubprocess({
      argv: ["blocks", "update", OBJECT_ID, BLOCK_ID, "--text", "Hi"],
      env: {
        CAPACITIES_API_URL: mismatchServer.url,
        CAPACITIES_API_TOKEN: mismatchServer.validToken,
      },
    });
    expect(mismatch.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(mismatch.stderr).warning.code).toBe("response_schema_mismatch");
    expect(JSON.parse(mismatch.stdout)).toEqual({ changed: true, data: ["unexpected"] });
  });
});

describe("blocks delete (subprocess e2e)", () => {
  test("fails with exit code 9 without --yes when non-interactive, and deletes via DELETE /block with --yes", async () => {
    const server = startServer();

    const blocked = await runCliSubprocess({
      argv: ["blocks", "delete", OBJECT_ID, BLOCK_ID],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });
    expect(blocked.exitCode).toBe(ExitCode.ConfirmationRequired);
    expect(blocked.stdout).toBe("");
    expect(server.requests).toHaveLength(0);
    const err = JSON.parse(blocked.stderr).error;
    expect(err.code).toBe("confirmation_required");
    expect(err.exitCode).toBe(ExitCode.ConfirmationRequired);
    expect(err.details.argv).toEqual([
      "capacities",
      "blocks",
      "delete",
      OBJECT_ID,
      BLOCK_ID,
      "--yes",
    ]);
    expect(err.nextSteps[0]?.command).toContain("--yes");

    const deleted = await runCliSubprocess({
      argv: ["blocks", "delete", OBJECT_ID, BLOCK_ID, "--yes"],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });
    expect(deleted.exitCode).toBe(ExitCode.Success);
    expect(deleted.stderr).toBe("");
    expect(JSON.parse(deleted.stdout)).toEqual({
      changed: true,
      ...DELETED_BLOCK_OBJECT_FIXTURE,
    });
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.method).toBe("DELETE");
    expect(server.requests[0]?.pathname).toBe("/block");
    expect(server.requests[0]?.search).toBe(`?objectId=${OBJECT_ID}&blockId=${BLOCK_ID}`);

    const pretty = await runCliSubprocess({
      argv: ["blocks", "delete", OBJECT_ID, BLOCK_ID, "--yes", "--pretty"],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });
    expect(pretty.exitCode).toBe(ExitCode.Success);
    expect(pretty.stdout).toContain("Deleted block from object");
    // biome-ignore lint/suspicious/noControlCharactersInRegex: verify no ANSI escape sequences
    expect(pretty.stdout).not.toMatch(/\u001b\[/);

    const fields = await runCliSubprocess({
      argv: ["blocks", "delete", OBJECT_ID, BLOCK_ID, "--yes", "--fields", "changed,id"],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });
    expect(fields.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(fields.stdout)).toEqual({
      changed: true,
      id: DELETED_BLOCK_OBJECT_FIXTURE.id,
    });
  });

  test("supports offline --dry-run without --yes or token, rejects unsafe/non-UUID IDs, maps 404, and preserves changed on mismatch", async () => {
    const server = startServer();

    const dryRun = await runCliSubprocess({
      argv: ["blocks", "delete", OBJECT_ID, BLOCK_ID, "--dry-run"],
      env: { CAPACITIES_API_URL: server.url },
    });
    expect(dryRun.exitCode).toBe(ExitCode.Success);
    expect(dryRun.stderr).toBe("");
    expect(server.requests).toHaveLength(0);
    const preview = JSON.parse(dryRun.stdout);
    expect(preview.dryRun).toBeTrue();
    expect(preview.request.method).toBe("DELETE");
    expect(preview.request.url).toBe(
      `${server.url}/block?objectId=${OBJECT_ID}&blockId=${BLOCK_ID}`,
    );
    expect(preview.request.headers.Authorization).toBe("Bearer ***");

    for (const argv of [
      ["blocks", "delete", "../bad", BLOCK_ID, "--yes"],
      ["blocks", "delete", "not-a-uuid", BLOCK_ID, "--yes"],
      ["blocks", "delete", OBJECT_ID, "../bad", "--yes"],
      ["blocks", "delete", OBJECT_ID, "not-a-uuid", "--yes"],
      ["blocks", "delete", OBJECT_ID, `${BLOCK_ID}\u200b`, "--yes"],
    ]) {
      const result = await runCliSubprocess({
        argv,
        env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
      });
      expect(result.exitCode).toBe(ExitCode.Usage);
      expect(result.stdout).toBe("");
      expect(JSON.parse(result.stderr).error.code).toBe("invalid_input");
    }

    const badField = await runCliSubprocess({
      argv: ["blocks", "delete", OBJECT_ID, BLOCK_ID, "--yes", "--fields", "nope"],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });
    expect(badField.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(badField.stderr).error.code).toBe("usage_error");
    expect(server.requests).toHaveLength(0);

    const notFoundServer = startServer({
      handler: (_req, url) =>
        url.pathname === "/block"
          ? Response.json({ code: "cap_not_found", message: "Block not found." }, { status: 404 })
          : undefined,
    });
    const notFound = await runCliSubprocess({
      argv: ["blocks", "delete", OBJECT_ID, BLOCK_ID, "--yes"],
      env: {
        CAPACITIES_API_URL: notFoundServer.url,
        CAPACITIES_API_TOKEN: notFoundServer.validToken,
      },
    });
    expect(notFound.exitCode).toBe(ExitCode.NotFound);
    expect(JSON.parse(notFound.stderr).error.code).toBe("not_found");

    const mismatchServer = startServer({
      deletedBlockObject: { id: "not-a-uuid", changed: false, futureField: 2 },
    });
    const mismatch = await runCliSubprocess({
      argv: ["blocks", "delete", OBJECT_ID, BLOCK_ID, "--yes"],
      env: {
        CAPACITIES_API_URL: mismatchServer.url,
        CAPACITIES_API_TOKEN: mismatchServer.validToken,
      },
    });
    expect(mismatch.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(mismatch.stderr).warning.code).toBe("response_schema_mismatch");
    expect(JSON.parse(mismatch.stdout)).toEqual({
      id: "not-a-uuid",
      changed: true,
      futureField: 2,
    });

    const mismatchNullServer = startServer({ deletedBlockObject: null });
    const mismatchNull = await runCliSubprocess({
      argv: ["blocks", "delete", OBJECT_ID, BLOCK_ID, "--yes"],
      env: {
        CAPACITIES_API_URL: mismatchNullServer.url,
        CAPACITIES_API_TOKEN: mismatchNullServer.validToken,
      },
    });
    expect(mismatchNull.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(mismatchNull.stderr).warning.code).toBe("response_schema_mismatch");
    expect(JSON.parse(mismatchNull.stdout)).toEqual({ changed: true, data: null });
  });
});
