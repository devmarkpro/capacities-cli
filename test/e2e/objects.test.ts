import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExitCode } from "../../src/core/exit-codes";
import { OBJECT_SEARCH_FIXTURE } from "../fixtures/api";
import {
  CURSOR_PAGE_2,
  CURSOR_PAGE_3,
  OBJECT_LIST_PAGES_FIXTURE,
} from "../fixtures/objects-pagination";
import { type FakeCapacitiesServer, startFakeCapacitiesServer } from "./fake-server";
import { runCliSubprocess } from "./runner";

const TAG_UUID = "5cd11f44-88f9-448b-9875-af8ff1a5b2b9";
const COLLECTION_UUID = "f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01";
const CUSTOM_STRUCTURE_UUID = "9b4f9030-9f5c-4140-8b2f-7102c88e734e";

const servers: FakeCapacitiesServer[] = [];
const tempDirs: string[] = [];

function startServer(options?: Parameters<typeof startFakeCapacitiesServer>[0]) {
  const server = startFakeCapacitiesServer(options);
  servers.push(server);
  return server;
}

function authEnv(server: FakeCapacitiesServer) {
  return {
    CAPACITIES_API_URL: server.url,
    CAPACITIES_API_TOKEN: server.validToken,
  };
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

describe("objects search (subprocess e2e)", () => {
  test("sends POST /objects/search with positional query, structure filters and limit", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: [
        "objects",
        "search",
        "project alpha",
        "--structure-id",
        "RootPage",
        "--structure-id",
        CUSTOM_STRUCTURE_UUID,
        "--limit",
        "10",
        "--json",
      ],
      env: authEnv(server),
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual(OBJECT_SEARCH_FIXTURE);
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.method).toBe("POST");
    expect(server.requests[0]?.pathname).toBe("/objects/search");
    expect(JSON.parse(server.requests[0]?.body ?? "")).toEqual({
      query: "project alpha",
      structureIds: ["RootPage", CUSTOM_STRUCTURE_UUID],
      limit: 10,
    });
  });

  test("supports --data inline, @file, and stdin (-), and rejects conflicts with convenience flags", async () => {
    const server = startServer();

    const inlineRes = await runCliSubprocess({
      argv: ["objects", "search", "--data", '{"query":"roadmap","limit":5}'],
      env: authEnv(server),
    });
    expect(inlineRes.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(server.requests[0]?.body ?? "")).toEqual({ query: "roadmap", limit: 5 });

    const dir = mkdtempSync(join(tmpdir(), "cap-search-"));
    tempDirs.push(dir);
    const bodyFile = join(dir, "search.json");
    writeFileSync(bodyFile, JSON.stringify({ query: "from file", structureIds: ["RootPage"] }));

    const fileRes = await runCliSubprocess({
      argv: ["objects", "search", "--data", `@${bodyFile}`],
      env: authEnv(server),
    });
    expect(fileRes.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(server.requests[1]?.body ?? "")).toEqual({
      query: "from file",
      structureIds: ["RootPage"],
    });

    const stdinRes = await runCliSubprocess({
      argv: ["objects", "search", "--data", "-"],
      stdin: JSON.stringify({ query: "from stdin" }),
      env: authEnv(server),
    });
    expect(stdinRes.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(server.requests[2]?.body ?? "")).toEqual({ query: "from stdin" });

    const conflictQuery = await runCliSubprocess({
      argv: ["objects", "search", "alpha", "--data", '{"query":"beta"}'],
      env: authEnv(server),
    });
    expect(conflictQuery.exitCode).toBe(ExitCode.Usage);
    expect(conflictQuery.stdout).toBe("");
    expect(JSON.parse(conflictQuery.stderr).error.code).toBe("usage_error");
    expect(JSON.parse(conflictQuery.stderr).error.message).toContain("query");

    const conflictStructure = await runCliSubprocess({
      argv: [
        "objects",
        "search",
        "--structure-id",
        "RootPage",
        "--data",
        '{"query":"alpha","structureIds":["RootTask"]}',
      ],
      env: authEnv(server),
    });
    expect(conflictStructure.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(conflictStructure.stderr).error.message).toContain("structureIds");
    expect(server.requests).toHaveLength(3);
  });

  test("validates limit/query/structureId locally and rejects --cursor and --all", async () => {
    const server = startServer();

    const overLimit = await runCliSubprocess({
      argv: ["objects", "search", "alpha", "--limit", "51"],
      env: authEnv(server),
    });
    expect(overLimit.exitCode).toBe(ExitCode.Usage);
    expect(overLimit.stdout).toBe("");
    expect(JSON.parse(overLimit.stderr).error.code).toBe("invalid_input");

    const emptyQuery = await runCliSubprocess({
      argv: ["objects", "search", "   "],
      env: authEnv(server),
    });
    expect(emptyQuery.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(emptyQuery.stderr).error.code).toBe("invalid_input");

    const unsafeStructure = await runCliSubprocess({
      argv: ["objects", "search", "alpha", "--structure-id", "../RootPage"],
      env: authEnv(server),
    });
    expect(unsafeStructure.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(unsafeStructure.stderr).error.code).toBe("invalid_input");

    const withAll = await runCliSubprocess({
      argv: ["objects", "search", "alpha", "--all"],
      env: authEnv(server),
    });
    expect(withAll.exitCode).toBe(ExitCode.Usage);
    expect(withAll.stdout).toBe("");
    expect(JSON.parse(withAll.stderr).error.code).toBe("usage_error");

    const withCursor = await runCliSubprocess({
      argv: ["objects", "search", "alpha", "--cursor", CURSOR_PAGE_2],
      env: authEnv(server),
    });
    expect(withCursor.exitCode).toBe(ExitCode.Usage);
    expect(withCursor.stdout).toBe("");
    expect(JSON.parse(withCursor.stderr).error.code).toBe("usage_error");

    expect(server.requests).toHaveLength(0);
  });

  test("supports --fields projection and --pretty table without ANSI escapes", async () => {
    const server = startServer();

    const fieldsRes = await runCliSubprocess({
      argv: ["objects", "search", "alpha", "--fields", "results.id,results.title"],
      env: authEnv(server),
    });
    expect(fieldsRes.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(fieldsRes.stdout)).toEqual({
      results: OBJECT_SEARCH_FIXTURE.results.map(({ id, title }) => ({ id, title })),
    });

    const prettyRes = await runCliSubprocess({
      argv: ["objects", "search", "alpha", "--pretty"],
      env: authEnv(server),
    });
    expect(prettyRes.exitCode).toBe(ExitCode.Success);
    expect(prettyRes.stderr).toBe("");
    expect(prettyRes.stdout).toContain("Project Alpha");
    expect(prettyRes.stdout).toContain("Architecture Handbook");
    // biome-ignore lint/suspicious/noControlCharactersInRegex: verify no ANSI escape sequences
    expect(prettyRes.stdout).not.toMatch(/\u001b\[/);
  });
});

describe("objects structure / tag / collection (subprocess e2e)", () => {
  test("objects structure returns { items, nextCursor }, respects --cursor and --page-size, and returns nextCursor: null on last page", async () => {
    const server = startServer();

    const page1 = await runCliSubprocess({
      argv: ["objects", "structure", "RootPage", "--json"],
      env: authEnv(server),
    });
    expect(page1.exitCode).toBe(ExitCode.Success);
    expect(page1.stderr).toBe("");
    expect(JSON.parse(page1.stdout)).toEqual({
      items: OBJECT_LIST_PAGES_FIXTURE[0]?.results,
      nextCursor: CURSOR_PAGE_2,
    });
    const req1 = new URLSearchParams(server.requests[0]?.search);
    expect(server.requests[0]?.pathname).toBe("/objects/structure");
    expect(req1.get("id")).toBe("RootPage");
    expect(req1.get("pageSize")).toBe("100");
    expect(req1.get("cursor")).toBeNull();

    const lastPage = await runCliSubprocess({
      argv: ["objects", "structure", "RootPage", "--cursor", CURSOR_PAGE_3, "--page-size", "25"],
      env: authEnv(server),
    });
    expect(lastPage.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(lastPage.stdout)).toEqual({
      items: OBJECT_LIST_PAGES_FIXTURE[2]?.results,
      nextCursor: null,
    });
    const req2 = new URLSearchParams(server.requests[1]?.search);
    expect(req2.get("id")).toBe("RootPage");
    expect(req2.get("cursor")).toBe(CURSOR_PAGE_3);
    expect(req2.get("pageSize")).toBe("25");
  });

  test("objects tag and objects collection send expected query parameters and validate UUIDs locally", async () => {
    const server = startServer();

    const tagRes = await runCliSubprocess({
      argv: ["objects", "tag", TAG_UUID, "--json"],
      env: authEnv(server),
    });
    expect(tagRes.exitCode).toBe(ExitCode.Success);
    expect(server.requests[0]?.pathname).toBe("/objects/tag");
    expect(new URLSearchParams(server.requests[0]?.search).get("id")).toBe(TAG_UUID);

    const colRes = await runCliSubprocess({
      argv: ["objects", "collection", COLLECTION_UUID, "--json"],
      env: authEnv(server),
    });
    expect(colRes.exitCode).toBe(ExitCode.Success);
    expect(server.requests[1]?.pathname).toBe("/objects/collection");
    expect(new URLSearchParams(server.requests[1]?.search).get("id")).toBe(COLLECTION_UUID);

    const badTag = await runCliSubprocess({
      argv: ["objects", "tag", "not-a-uuid"],
      env: authEnv(server),
    });
    expect(badTag.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(badTag.stderr).error.code).toBe("invalid_input");

    const badCol = await runCliSubprocess({
      argv: ["objects", "collection", "../escape"],
      env: authEnv(server),
    });
    expect(badCol.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(badCol.stderr).error.code).toBe("invalid_input");

    const badStructure = await runCliSubprocess({
      argv: ["objects", "structure", "NotARealStructure"],
      env: authEnv(server),
    });
    expect(badStructure.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(badStructure.stderr).error.code).toBe("invalid_input");

    const badPageSize = await runCliSubprocess({
      argv: ["objects", "structure", "RootPage", "--page-size", "101"],
      env: authEnv(server),
    });
    expect(badPageSize.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(badPageSize.stderr).error.code).toBe("invalid_input");

    const badCursor = await runCliSubprocess({
      argv: ["objects", "structure", "RootPage", "--cursor", "bad-cursor"],
      env: authEnv(server),
    });
    expect(badCursor.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(badCursor.stderr).error.code).toBe("invalid_input");

    expect(server.requests).toHaveLength(2);
  });

  test("paginated --fields applies directly to each item and rejects unknown fields before sending a request", async () => {
    const server = startServer();

    const ok = await runCliSubprocess({
      argv: ["objects", "structure", "RootPage", "--fields", "id,title"],
      env: authEnv(server),
    });
    expect(ok.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(ok.stdout)).toEqual({
      items: OBJECT_LIST_PAGES_FIXTURE[0]?.results.map(({ id, title }) => ({ id, title })),
      nextCursor: CURSOR_PAGE_2,
    });
    expect(server.requests).toHaveLength(1);

    const bad = await runCliSubprocess({
      argv: ["objects", "structure", "RootPage", "--fields", "nope"],
      env: authEnv(server),
    });
    expect(bad.exitCode).toBe(ExitCode.Usage);
    expect(bad.stdout).toBe("");
    const err = JSON.parse(bad.stderr).error;
    expect(err.code).toBe("usage_error");
    expect(err.details.available).toEqual(["id", "structureId", "title"]);
    expect(server.requests).toHaveLength(1);
  });

  test("--all streams every page as NDJSON and supports --fields per streamed item", async () => {
    const server = startServer();

    const allRes = await runCliSubprocess({
      argv: ["objects", "structure", "RootPage", "--all"],
      env: authEnv(server),
    });
    expect(allRes.exitCode).toBe(ExitCode.Success);
    expect(allRes.stderr).toBe("");
    const allItems = allRes.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(allItems).toEqual(OBJECT_LIST_PAGES_FIXTURE.flatMap((page) => page.results));
    expect(server.requests).toHaveLength(3);

    const projectedRes = await runCliSubprocess({
      argv: ["objects", "tag", TAG_UUID, "--all", "--fields", "id,title"],
      env: authEnv(server),
    });
    expect(projectedRes.exitCode).toBe(ExitCode.Success);
    const projectedItems = projectedRes.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(projectedItems).toEqual(
      OBJECT_LIST_PAGES_FIXTURE.flatMap((page) =>
        page.results.map(({ id, title }) => ({ id, title })),
      ),
    );
  });

  test("--all with zero items outputs empty stdout and exits 0", async () => {
    const server = startServer({
      objectListPages: [{ results: [], nextCursor: null, hasMore: false }],
    });

    const res = await runCliSubprocess({
      argv: ["objects", "structure", "RootPage", "--all"],
      env: authEnv(server),
    });
    expect(res.exitCode).toBe(ExitCode.Success);
    expect(res.stdout).toBe("");
    expect(res.stderr).toBe("");
  });

  test("mid-stream HTTP 429 during --all preserves page 1 NDJSON items, does not retry, exits 5 with details.nextCursor and retryAfterSeconds, and resumes cleanly", async () => {
    const server = startServer({
      rateLimitOn: { cursor: CURSOR_PAGE_2, resetSeconds: 17, limit: 30 },
    });

    const failed = await runCliSubprocess({
      argv: ["objects", "structure", "RootPage", "--all"],
      env: authEnv(server),
    });

    expect(failed.exitCode).toBe(ExitCode.RateLimited);
    // Exactly 2 requests sent (page 1 succeeded, page 2 got 429 and was NOT retried).
    expect(server.requests).toHaveLength(2);
    const emittedLines = failed.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(emittedLines).toEqual(OBJECT_LIST_PAGES_FIXTURE[0]?.results ?? []);

    const err = JSON.parse(failed.stderr).error;
    expect(err.code).toBe("rate_limited");
    expect(err.exitCode).toBe(ExitCode.RateLimited);
    expect(err.retryable).toBeTrue();
    expect(err.details.retryAfterSeconds).toBe(17);
    expect(err.details.nextCursor).toBe(CURSOR_PAGE_2);
    expect(err.nextSteps[0].command).toContain(`--cursor ${CURSOR_PAGE_2}`);

    // Resuming on a non-rate-limited server from details.nextCursor finishes the remaining pages.
    const cleanServer = startServer();
    const resumed = await runCliSubprocess({
      argv: ["objects", "structure", "RootPage", "--all", "--cursor", err.details.nextCursor],
      env: authEnv(cleanServer),
    });
    expect(resumed.exitCode).toBe(ExitCode.Success);
    const resumedItems = resumed.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect([...emittedLines, ...resumedItems]).toEqual(
      OBJECT_LIST_PAGES_FIXTURE.flatMap((page) => page.results),
    );
  });

  test("paginated --pretty renders table with Next cursor hint and no ANSI escapes", async () => {
    const server = startServer();
    const res = await runCliSubprocess({
      argv: ["objects", "collection", COLLECTION_UUID, "--pretty"],
      env: authEnv(server),
    });

    expect(res.exitCode).toBe(ExitCode.Success);
    expect(res.stderr).toBe("");
    expect(res.stdout).toContain("Project Alpha");
    expect(res.stdout).toContain(`Next cursor: ${CURSOR_PAGE_2}`);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: verify no ANSI escape sequences
    expect(res.stdout).not.toMatch(/\u001b\[/);
  });

  test("schema mismatch preserves raw response unchanged on single-page list with warning", async () => {
    const rawMismatch = {
      results: [{ id: "not-a-uuid", structureId: "RootPage", title: "Future Object" }],
      extraField: "preserved-raw-field",
    };
    const server = startServer({
      handler: (_req, url) =>
        url.pathname === "/objects/structure" ? Response.json(rawMismatch) : undefined,
    });

    const res = await runCliSubprocess({
      argv: ["objects", "structure", "RootPage", "--json"],
      env: authEnv(server),
    });

    expect(res.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(res.stderr).warning.code).toBe("response_schema_mismatch");
    expect(JSON.parse(res.stdout)).toEqual(rawMismatch);
  });

  test("--all fails with api_error and preserves emitted items when API returns hasMore: true with nextCursor: null", async () => {
    const server = startServer({
      objectListPages: [
        {
          results: [
            {
              id: "7d2e7f8a-4c3b-4e1d-9f0a-123456789abc",
              structureId: "RootPage",
              title: "Project Alpha",
            },
          ],
          nextCursor: null,
          hasMore: true,
        },
      ],
    });

    const res = await runCliSubprocess({
      argv: ["objects", "structure", "RootPage", "--all"],
      env: authEnv(server),
    });

    expect(res.exitCode).toBe(ExitCode.General);
    expect(JSON.parse(res.stdout.trim())).toEqual({
      id: "7d2e7f8a-4c3b-4e1d-9f0a-123456789abc",
      structureId: "RootPage",
      title: "Project Alpha",
    });
    const err = JSON.parse(res.stderr).error;
    expect(err.code).toBe("api_error");
    expect(err.details.hasMore).toBeTrue();
    expect(err.details.nextCursor).toBeNull();
  });

  test("--all fails closed with response_schema_mismatch warning then api_error on malformed first page", async () => {
    const server = startServer({
      handler: (_req, url) =>
        url.pathname === "/objects/structure"
          ? Response.json({ unexpected: true, results: "not-an-array" })
          : undefined,
    });

    const res = await runCliSubprocess({
      argv: ["objects", "structure", "RootPage", "--all"],
      env: authEnv(server),
    });

    expect(res.exitCode).toBe(ExitCode.General);
    expect(res.stdout).toBe("");
    expect(server.requests).toHaveLength(1);
    const stderrLines = res.stderr
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(stderrLines).toHaveLength(2);
    expect(stderrLines[0].warning.code).toBe("response_schema_mismatch");
    expect(stderrLines[1].error.code).toBe("api_error");
    expect(stderrLines[1].error.exitCode).toBe(ExitCode.General);
  });

  test("--all fails closed on malformed subsequent page, preserving earlier NDJSON items and sending no further requests", async () => {
    const server = startServer({
      handler: (_req, url) => {
        if (
          url.pathname === "/objects/structure" &&
          url.searchParams.get("cursor") === CURSOR_PAGE_2
        ) {
          return Response.json({
            results: [{ id: "not-a-uuid", structureId: "RootPage", title: "Malformed" }],
            nextCursor: CURSOR_PAGE_3,
            hasMore: true,
          });
        }
        return undefined;
      },
    });

    const res = await runCliSubprocess({
      argv: ["objects", "structure", "RootPage", "--all"],
      env: authEnv(server),
    });

    expect(res.exitCode).toBe(ExitCode.General);
    expect(server.requests).toHaveLength(2);
    const emittedLines = res.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(emittedLines).toEqual(OBJECT_LIST_PAGES_FIXTURE[0]?.results ?? []);

    const stderrLines = res.stderr
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(stderrLines).toHaveLength(2);
    expect(stderrLines[0].warning.code).toBe("response_schema_mismatch");
    expect(stderrLines[1].error.code).toBe("api_error");
    expect(stderrLines[1].error.exitCode).toBe(ExitCode.General);
  });
});

describe("objects time (subprocess e2e)", () => {
  test("serializes mode, range[from], range[to], repeated structureId, pageSize and cursor matching @capacities/api", async () => {
    const server = startServer();

    const res = await runCliSubprocess({
      argv: [
        "objects",
        "time",
        "--mode",
        "createdAt",
        "--from",
        "2026-01-01T00:00:00.000Z",
        "--to",
        "2026-02-01T00:00:00.000Z",
        "--structure-id",
        "RootPage",
        "--structure-id",
        CUSTOM_STRUCTURE_UUID,
        "--page-size",
        "50",
        "--json",
      ],
      env: authEnv(server),
    });

    expect(res.exitCode).toBe(ExitCode.Success);
    expect(res.stderr).toBe("");
    expect(JSON.parse(res.stdout)).toEqual({
      items: OBJECT_LIST_PAGES_FIXTURE[0]?.results,
      nextCursor: CURSOR_PAGE_2,
    });

    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.pathname).toBe("/objects/time");
    const params = new URLSearchParams(server.requests[0]?.search);
    expect(params.get("mode")).toBe("createdAt");
    expect(params.get("range[from]")).toBe("2026-01-01T00:00:00.000Z");
    expect(params.get("range[to]")).toBe("2026-02-01T00:00:00.000Z");
    expect(params.getAll("structureId")).toEqual(["RootPage", CUSTOM_STRUCTURE_UUID]);
    expect(params.get("pageSize")).toBe("50");
  });

  test("validates mode, required range bound, ISO 8601 offset, and from <= to locally before sending any request", async () => {
    const server = startServer();

    const missingBounds = await runCliSubprocess({
      argv: ["objects", "time", "--mode", "createdAt"],
      env: authEnv(server),
    });
    expect(missingBounds.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(missingBounds.stderr).error.code).toBe("invalid_input");

    const invertedRange = await runCliSubprocess({
      argv: [
        "objects",
        "time",
        "--mode",
        "lastUpdated",
        "--from",
        "2026-03-01T00:00:00.000Z",
        "--to",
        "2026-02-01T00:00:00.000Z",
      ],
      env: authEnv(server),
    });
    expect(invertedRange.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(invertedRange.stderr).error.code).toBe("invalid_input");

    const badMode = await runCliSubprocess({
      argv: ["objects", "time", "--mode", "invalid", "--from", "2026-01-01T00:00:00.000Z"],
      env: authEnv(server),
    });
    expect(badMode.exitCode).toBe(ExitCode.Usage);
    const badModeErr = JSON.parse(badMode.stderr).error;
    expect(badModeErr.code).toBe("invalid_input");
    expect(badModeErr.message).toContain("createdAt");
    expect(badModeErr.message).toContain("lastUpdated");

    const missingOffset = await runCliSubprocess({
      argv: ["objects", "time", "--mode", "createdAt", "--from", "2026-01-01T00:00:00"],
      env: authEnv(server),
    });
    expect(missingOffset.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(missingOffset.stderr).error.code).toBe("invalid_input");

    expect(server.requests).toHaveLength(0);
  });

  test("objects time supports --all streaming and rejects missing token without leaking secrets", async () => {
    const server = startServer();

    const streamed = await runCliSubprocess({
      argv: [
        "objects",
        "time",
        "--mode",
        "lastUpdated",
        "--to",
        "2026-02-01T00:00:00+02:00",
        "--all",
      ],
      env: authEnv(server),
    });
    expect(streamed.exitCode).toBe(ExitCode.Success);
    expect(
      streamed.stdout
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    ).toEqual(OBJECT_LIST_PAGES_FIXTURE.flatMap((page) => page.results));

    const badToken = await runCliSubprocess({
      argv: ["objects", "time", "--mode", "createdAt", "--from", "2026-01-01T00:00:00.000Z"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: "cap-api-secret-leak-check",
      },
    });
    expect(badToken.exitCode).toBe(ExitCode.Auth);
    expect(badToken.stdout).toBe("");
    expect(badToken.stderr).not.toContain("secret-leak-check");
    expect(JSON.parse(badToken.stderr).error.code).toBe("not_authenticated");
  });
});
