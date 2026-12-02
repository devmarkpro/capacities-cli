import { afterEach, describe, expect, test } from "bun:test";
import {
  type FakeCapacitiesServer,
  startFakeCapacitiesServer,
} from "../../../test/e2e/fake-server";
import { SPACE_FIXTURE, SPACE_STRUCTURES_FIXTURE } from "../../../test/fixtures/api";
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

describe("space commands (in-process)", () => {
  test("space get returns JSON and renders --pretty with and without icon", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const jsonCtx = createInProcessRuntime(env);
    expect(await runCli(["space", "get"], jsonCtx.runtime)).toBe(ExitCode.Success);
    expect(JSON.parse(jsonCtx.stdout())).toEqual(SPACE_FIXTURE);

    const prettyCtx = createInProcessRuntime(env);
    expect(await runCli(["space", "get", "--pretty"], prettyCtx.runtime)).toBe(ExitCode.Success);
    expect(prettyCtx.stdout()).toContain(SPACE_FIXTURE.title);
    expect(prettyCtx.stdout()).toContain(SPACE_FIXTURE.id);
    expect(prettyCtx.stdout()).toContain("emoji");

    const noIconServer = startServer({ space: { id: SPACE_FIXTURE.id, title: "Plain Space" } });
    const noIconCtx = createInProcessRuntime({
      CAPACITIES_API_URL: noIconServer.url,
      CAPACITIES_API_TOKEN: noIconServer.validToken,
    });
    expect(await runCli(["space", "get", "--pretty"], noIconCtx.runtime)).toBe(ExitCode.Success);
    expect(noIconCtx.stdout()).toContain("Plain Space");
    expect(noIconCtx.stdout()).not.toContain("Icon");
  });

  test("space get falls back to indented JSON in --pretty mode on schema mismatch", async () => {
    const server = startServer({ space: { id: "not-a-uuid", unexpected: true } });
    const ctx = createInProcessRuntime({
      CAPACITIES_API_URL: server.url,
      CAPACITIES_API_TOKEN: server.validToken,
    });

    expect(await runCli(["space", "get", "--pretty"], ctx.runtime)).toBe(ExitCode.Success);
    expect(JSON.parse(ctx.stdout())).toEqual({ id: "not-a-uuid", unexpected: true });
    expect(ctx.stderr()).toContain("did not match the expected SDK schema");
  });

  test("space structures renders tables, empty state, and schema-mismatch fallback", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const jsonCtx = createInProcessRuntime(env);
    expect(await runCli(["space", "structures"], jsonCtx.runtime)).toBe(ExitCode.Success);
    expect(JSON.parse(jsonCtx.stdout())).toEqual(SPACE_STRUCTURES_FIXTURE);

    const prettyCtx = createInProcessRuntime(env);
    expect(await runCli(["space", "structures", "--pretty"], prettyCtx.runtime)).toBe(
      ExitCode.Success,
    );
    expect(prettyCtx.stdout()).toContain("RootPage");
    expect(prettyCtx.stdout()).toContain("Book");

    const emptyServer = startServer({ structures: { structures: [] } });
    const emptyCtx = createInProcessRuntime({
      CAPACITIES_API_URL: emptyServer.url,
      CAPACITIES_API_TOKEN: emptyServer.validToken,
    });
    expect(await runCli(["space", "structures", "--pretty"], emptyCtx.runtime)).toBe(
      ExitCode.Success,
    );
    expect(emptyCtx.stdout()).toBe("No structures found.\n");

    const mismatchServer = startServer({ structures: { unexpected: "shape" } });
    const mismatchCtx = createInProcessRuntime({
      CAPACITIES_API_URL: mismatchServer.url,
      CAPACITIES_API_TOKEN: mismatchServer.validToken,
    });
    expect(await runCli(["space", "structures", "--pretty"], mismatchCtx.runtime)).toBe(
      ExitCode.Success,
    );
    expect(JSON.parse(mismatchCtx.stdout())).toEqual({ unexpected: "shape" });
    expect(mismatchCtx.stderr()).toContain("did not match the expected SDK schema");
  });
});
