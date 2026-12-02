import { afterEach, describe, expect, test } from "bun:test";
import {
  type FakeCapacitiesServer,
  startFakeCapacitiesServer,
} from "../../../test/e2e/fake-server";
import { OBJECT_SEARCH_FIXTURE } from "../../../test/fixtures/api";
import {
  CURSOR_PAGE_2,
  OBJECT_LIST_PAGES_FIXTURE,
} from "../../../test/fixtures/objects-pagination";
import { MemoryTokenStore } from "../../auth/token-store";
import { runCli } from "../../cli/run";
import type { Runtime } from "../../cli/runtime";
import { ExitCode } from "../../core/exit-codes";

const servers: FakeCapacitiesServer[] = [];

function startServer(options?: Parameters<typeof startFakeCapacitiesServer>[0]) {
  const server = startFakeCapacitiesServer(options);
  servers.push(server);
  return server;
}

afterEach(() => {
  while (servers.length > 0) {
    servers.pop()?.stop();
  }
});

function createInProcessRuntime(env: Record<string, string | undefined>) {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const runtime: Runtime = {
    env,
    stdout: { isTTY: false, write: (text) => stdoutChunks.push(text) },
    stderr: { isTTY: false, write: (text) => stderrChunks.push(text) },
    stdin: {
      isTTY: false,
      readAll: async () => "",
      readSecret: async () => "",
      readLine: async () => "",
    },
    fetch,
    tokenStore: new MemoryTokenStore(),
    readFile: async () => "",
  };
  return {
    runtime,
    stdout: () => stdoutChunks.join(""),
    stderr: () => stderrChunks.join(""),
  };
}

describe("objects commands (in-process)", () => {
  test("objects search returns JSON, renders --pretty tables and empty state, and falls back on mismatch", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const jsonCtx = createInProcessRuntime(env);
    expect(
      await runCli(
        ["objects", "search", "alpha", "--structure-id", "RootPage", "--limit", "5"],
        jsonCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(jsonCtx.stdout())).toEqual(OBJECT_SEARCH_FIXTURE);

    const prettyCtx = createInProcessRuntime(env);
    expect(await runCli(["objects", "search", "alpha", "--pretty"], prettyCtx.runtime)).toBe(
      ExitCode.Success,
    );
    expect(prettyCtx.stdout()).toContain("Project Alpha");
    expect(prettyCtx.stdout()).toContain("STRUCTURE");

    const emptyServer = startServer({ searchResults: { results: [] } });
    const emptyCtx = createInProcessRuntime({
      CAPACITIES_API_URL: emptyServer.url,
      CAPACITIES_API_TOKEN: emptyServer.validToken,
    });
    expect(await runCli(["objects", "search", "nothing", "--pretty"], emptyCtx.runtime)).toBe(
      ExitCode.Success,
    );
    expect(emptyCtx.stdout()).toBe("No objects found.\n");

    const mismatchServer = startServer({ searchResults: { bad: true } as never });
    const mismatchCtx = createInProcessRuntime({
      CAPACITIES_API_URL: mismatchServer.url,
      CAPACITIES_API_TOKEN: mismatchServer.validToken,
    });
    expect(await runCli(["objects", "search", "alpha", "--pretty"], mismatchCtx.runtime)).toBe(
      ExitCode.Success,
    );
    expect(JSON.parse(mismatchCtx.stdout())).toEqual({ bad: true });
    expect(mismatchCtx.stderr()).toContain("did not match the expected SDK schema");
  });

  test("objects structure, tag, collection, and time support single-page, --pretty, and --all streaming", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const structurePretty = createInProcessRuntime(env);
    expect(
      await runCli(["objects", "structure", "RootPage", "--pretty"], structurePretty.runtime),
    ).toBe(ExitCode.Success);
    expect(structurePretty.stdout()).toContain(
      OBJECT_LIST_PAGES_FIXTURE[0]?.results[0]?.title ?? "",
    );
    expect(structurePretty.stdout()).toContain(`Next cursor: ${CURSOR_PAGE_2}`);

    const tagAll = createInProcessRuntime(env);
    expect(
      await runCli(
        ["objects", "tag", "5cd11f44-88f9-448b-9875-af8ff1a5b2b9", "--all", "--fields", "id,title"],
        tagAll.runtime,
      ),
    ).toBe(ExitCode.Success);
    const streamedLines = tagAll.stdout().trimEnd().split("\n");
    expect(streamedLines).toHaveLength(4);
    expect(JSON.parse(streamedLines[0] ?? "")).toEqual({
      id: OBJECT_LIST_PAGES_FIXTURE[0]?.results[0]?.id,
      title: OBJECT_LIST_PAGES_FIXTURE[0]?.results[0]?.title,
    });

    const collectionJson = createInProcessRuntime(env);
    expect(
      await runCli(
        [
          "objects",
          "collection",
          "f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01",
          "--cursor",
          CURSOR_PAGE_2,
        ],
        collectionJson.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(collectionJson.stdout()).items).toEqual(
      OBJECT_LIST_PAGES_FIXTURE[1]?.results,
    );

    const timeAll = createInProcessRuntime(env);
    expect(
      await runCli(
        [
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
          "--all",
        ],
        timeAll.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(timeAll.stdout().trimEnd().split("\n")).toHaveLength(4);
  });

  test("objects time validates range locally and objects structure preserves partial NDJSON on 429", async () => {
    const server = startServer({
      rateLimitOn: { cursor: CURSOR_PAGE_2, resetSeconds: 19, pathname: "/objects/structure" },
    });
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const invalidTime = createInProcessRuntime(env);
    expect(await runCli(["objects", "time", "--mode", "createdAt"], invalidTime.runtime)).toBe(
      ExitCode.Usage,
    );
    expect(JSON.parse(invalidTime.stderr()).error.code).toBe("invalid_input");
    expect(server.requests).toHaveLength(0);

    const rateLimited = createInProcessRuntime(env);
    expect(await runCli(["objects", "structure", "RootPage", "--all"], rateLimited.runtime)).toBe(
      ExitCode.RateLimited,
    );
    const items = rateLimited.stdout().trimEnd().split("\n");
    expect(items).toHaveLength(2);
    const errPayload = JSON.parse(rateLimited.stderr()).error as {
      code: string;
      details: { nextCursor: string; retryAfterSeconds: number };
    };
    expect(errPayload.code).toBe("rate_limited");
    expect(errPayload.details.nextCursor).toBe(CURSOR_PAGE_2);
    expect(errPayload.details.retryAfterSeconds).toBe(19);
  });
});
