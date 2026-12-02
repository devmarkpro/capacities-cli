import { afterEach, describe, expect, test } from "bun:test";
import { MemoryTokenStore, UnavailableTokenStore } from "../../src/auth/token-store";
import { runCli } from "../../src/cli/run";
import type { Runtime, TokenStore } from "../../src/cli/runtime";
import { ExitCode } from "../../src/core/exit-codes";
import { SPACE_FIXTURE } from "../fixtures/api";
import { type FakeCapacitiesServer, startFakeCapacitiesServer } from "./fake-server";
import { runCliSubprocess } from "./runner";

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

function createInProcessRuntime(options: {
  env?: Record<string, string | undefined>;
  stdinText?: string;
  stdinTTY?: boolean;
  stderrTTY?: boolean;
  tokenStore?: TokenStore;
}) {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const tokenStore = options.tokenStore ?? new MemoryTokenStore();
  let secretPrompted = false;

  const runtime: Runtime = {
    env: options.env ?? {},
    stdout: { isTTY: false, write: (text) => stdoutChunks.push(text) },
    stderr: { isTTY: options.stderrTTY ?? false, write: (text) => stderrChunks.push(text) },
    stdin: {
      isTTY: options.stdinTTY ?? false,
      readAll: async () => options.stdinText ?? "",
      readSecret: async () => {
        secretPrompted = true;
        return options.stdinText ?? "";
      },
      readLine: async () => options.stdinText ?? "",
    },
    fetch,
    tokenStore,
    readFile: async () => {
      throw new Error("readFile not used");
    },
  };

  return {
    runtime,
    tokenStore,
    stdout: () => stdoutChunks.join(""),
    stderr: () => stderrChunks.join(""),
    wasSecretPrompted: () => secretPrompted,
  };
}

describe("authentication (in-process with MemoryTokenStore)", () => {
  test("auth login from stdin verifies token, stores it, and returns changed: true with space id and title", async () => {
    const server = startServer();
    const store = new MemoryTokenStore();
    const ctx = createInProcessRuntime({
      env: { CAPACITIES_API_URL: server.url },
      stdinText: `${server.validToken}\n`,
      tokenStore: store,
    });

    const code = await runCli(["auth", "login", "--json"], ctx.runtime);

    expect(code).toBe(ExitCode.Success);
    expect(ctx.stderr()).toBe("");
    expect(await store.get()).toBe(server.validToken);
    expect(JSON.parse(ctx.stdout())).toEqual({
      changed: true,
      space: {
        id: SPACE_FIXTURE.id,
        title: SPACE_FIXTURE.title,
      },
    });
  });

  test("auth login reports changed: false when storing the same token again", async () => {
    const server = startServer();
    const store = new MemoryTokenStore(server.validToken);
    const ctx = createInProcessRuntime({
      env: { CAPACITIES_API_URL: server.url },
      stdinText: `${server.validToken}\n`,
      tokenStore: store,
    });

    const code = await runCli(["auth", "login", "--json"], ctx.runtime);

    expect(code).toBe(ExitCode.Success);
    expect(JSON.parse(ctx.stdout())).toEqual({
      changed: false,
      space: { id: SPACE_FIXTURE.id, title: SPACE_FIXTURE.title },
    });
  });

  test("auth login redacts non-cap-api tokens when rejected by the API", async () => {
    const rawSecret = "non-standard-pasted-secret-98765";
    const server = startServer({
      handler: () =>
        Response.json(
          { code: "cap_not_authenticated", message: `Rejected ${rawSecret}` },
          { status: 401 },
        ),
    });
    const store = new MemoryTokenStore();
    const ctx = createInProcessRuntime({
      env: { CAPACITIES_API_URL: server.url },
      stdinText: rawSecret,
      tokenStore: store,
    });

    const code = await runCli(["auth", "login", "--json"], ctx.runtime);

    expect(code).toBe(ExitCode.Auth);
    expect(ctx.stderr()).not.toContain(rawSecret);
    expect(ctx.stdout()).toBe("");
  });

  test("auth login in a terminal prompts without echo when both stdin and stderr are terminals", async () => {
    const server = startServer();
    const store = new MemoryTokenStore();
    const ctx = createInProcessRuntime({
      env: { CAPACITIES_API_URL: server.url },
      stdinText: server.validToken,
      stdinTTY: true,
      stderrTTY: true,
      tokenStore: store,
    });

    const code = await runCli(["auth", "login", "--json"], ctx.runtime);

    expect(code).toBe(ExitCode.Success);
    expect(ctx.wasSecretPrompted()).toBeTrue();
    expect(await store.get()).toBe(server.validToken);
  });

  test("auth login refuses to prompt when stdin is a terminal but stderr is redirected", async () => {
    const server = startServer();
    const store = new MemoryTokenStore();
    const ctx = createInProcessRuntime({
      env: { CAPACITIES_API_URL: server.url },
      stdinText: server.validToken,
      stdinTTY: true,
      stderrTTY: false,
      tokenStore: store,
    });

    const code = await runCli(["auth", "login", "--json"], ctx.runtime);

    expect(code).toBe(ExitCode.Usage);
    expect(ctx.wasSecretPrompted()).toBeFalse();
    expect(await store.get()).toBeUndefined();
    const err = JSON.parse(ctx.stderr());
    expect(err.error.code).toBe("usage_error");
    expect(err.error.hint).toContain("CAPACITIES_API_TOKEN");
  });

  test("auth login warns when CAPACITIES_API_TOKEN is set in the environment", async () => {
    const server = startServer();
    const store = new MemoryTokenStore();
    const ctx = createInProcessRuntime({
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
      stdinText: server.validToken,
      tokenStore: store,
    });

    const code = await runCli(["auth", "login", "--json"], ctx.runtime);

    expect(code).toBe(ExitCode.Success);
    const warningLine = JSON.parse(ctx.stderr().trim());
    expect(warningLine.warning.code).toBe("env_token_overrides_keychain");
    expect(warningLine.warning.message).toContain("CAPACITIES_API_TOKEN");
  });

  test("auth login rejects malformed or non-UUID /space response with api_error and stores nothing", async () => {
    for (const badSpace of [
      null,
      { id: "", title: "Unexpected service" },
      { id: "not-a-uuid", title: "Bad" },
    ]) {
      const server = startServer({ space: badSpace });
      const store = new MemoryTokenStore();
      const ctx = createInProcessRuntime({
        env: { CAPACITIES_API_URL: server.url },
        stdinText: server.validToken,
        tokenStore: store,
      });

      const code = await runCli(["auth", "login", "--json"], ctx.runtime);

      expect(code).toBe(ExitCode.General);
      expect(ctx.stdout()).toBe("");
      expect(await store.get()).toBeUndefined();
      const lastLine = ctx.stderr().trim().split("\n").at(-1) ?? "";
      expect(JSON.parse(lastLine).error.code).toBe("api_error");
    }
  });

  test("auth login rejects invalid token without storing it (not_authenticated, exit 3)", async () => {
    const server = startServer();
    const store = new MemoryTokenStore();
    const ctx = createInProcessRuntime({
      env: { CAPACITIES_API_URL: server.url },
      stdinText: "cap-api-wrong-secret-token",
      tokenStore: store,
    });

    const code = await runCli(["auth", "login", "--json"], ctx.runtime);

    expect(code).toBe(ExitCode.Auth);
    expect(ctx.stdout()).toBe("");
    expect(await store.get()).toBeUndefined();
    expect(ctx.stderr()).not.toContain("wrong-secret-token");
    const err = JSON.parse(ctx.stderr());
    expect(err.error.code).toBe("not_authenticated");
    expect(err.error.exitCode).toBe(ExitCode.Auth);
  });

  test("auth login fails with keychain_unavailable when no keychain is available", async () => {
    const server = startServer();
    const ctx = createInProcessRuntime({
      env: { CAPACITIES_API_URL: server.url },
      stdinText: server.validToken,
      tokenStore: new UnavailableTokenStore(),
    });

    const code = await runCli(["auth", "login", "--json"], ctx.runtime);

    expect(code).toBe(ExitCode.General);
    expect(ctx.stdout()).toBe("");
    const err = JSON.parse(ctx.stderr());
    expect(err.error.code).toBe("keychain_unavailable");
    expect(err.error.hint).toContain("CAPACITIES_API_TOKEN");
  });

  test("auth logout removes stored token (changed: true) and succeeds when none stored (changed: false)", async () => {
    const store = new MemoryTokenStore("cap-api-stored");

    const first = createInProcessRuntime({ tokenStore: store });
    expect(await runCli(["auth", "logout", "--json"], first.runtime)).toBe(ExitCode.Success);
    expect(JSON.parse(first.stdout())).toEqual({ changed: true });
    expect(await store.get()).toBeUndefined();

    const second = createInProcessRuntime({ tokenStore: store });
    expect(await runCli(["auth", "logout", "--json"], second.runtime)).toBe(ExitCode.Success);
    expect(JSON.parse(second.stdout())).toEqual({ changed: false });
  });

  test("auth status reports env source when CAPACITIES_API_TOKEN is set (and env wins over keychain)", async () => {
    const server = startServer();
    const store = new MemoryTokenStore("cap-api-different-keychain-token");
    const ctx = createInProcessRuntime({
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
      tokenStore: store,
    });

    const code = await runCli(["auth", "status", "--json"], ctx.runtime);

    expect(code).toBe(ExitCode.Success);
    expect(JSON.parse(ctx.stdout())).toEqual({
      source: "env",
      space: { id: SPACE_FIXTURE.id, title: SPACE_FIXTURE.title },
    });
  });

  test("auth status falls back to keychain when CAPACITIES_API_TOKEN is unset", async () => {
    const server = startServer();
    const store = new MemoryTokenStore(server.validToken);
    const ctx = createInProcessRuntime({
      env: { CAPACITIES_API_URL: server.url },
      tokenStore: store,
    });

    const code = await runCli(["auth", "status", "--json"], ctx.runtime);

    expect(code).toBe(ExitCode.Success);
    expect(JSON.parse(ctx.stdout())).toEqual({
      source: "keychain",
      space: { id: SPACE_FIXTURE.id, title: SPACE_FIXTURE.title },
    });
  });

  test("auth status fails with auth_required (exit 3) when no token is available", async () => {
    const server = startServer();
    const ctx = createInProcessRuntime({
      env: { CAPACITIES_API_URL: server.url },
      tokenStore: new MemoryTokenStore(),
    });

    const code = await runCli(["auth", "status", "--json"], ctx.runtime);

    expect(code).toBe(ExitCode.Auth);
    expect(ctx.stdout()).toBe("");
    expect(server.requests).toHaveLength(0);
    const err = JSON.parse(ctx.stderr());
    expect(err.error.code).toBe("auth_required");
  });

  test("headless space get succeeds with CAPACITIES_API_TOKEN even when keychain is unavailable", async () => {
    const server = startServer();
    const ctx = createInProcessRuntime({
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
      tokenStore: new UnavailableTokenStore(),
    });

    const code = await runCli(["space", "get", "--json"], ctx.runtime);

    expect(code).toBe(ExitCode.Success);
    expect(JSON.parse(ctx.stdout())).toEqual(SPACE_FIXTURE);
  });
});

describe("authentication subprocess rules", () => {
  test("rejects --token option with usage error and hint naming CAPACITIES_API_TOKEN and auth login", async () => {
    const result = await runCliSubprocess({
      argv: ["space", "get", "--token", "cap-api-leak-check-123"],
    });

    expect(result.exitCode).toBe(ExitCode.Usage);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain("leak-check-123");
    const parsed = JSON.parse(result.stderr);
    expect(parsed.error.code).toBe("usage_error");
    expect(parsed.error.hint).toContain("CAPACITIES_API_TOKEN");
    expect(parsed.error.hint).toContain("capacities auth login");
  });

  test("auth login fails fast instead of hanging when stdin is an open idle pipe", async () => {
    const startedAt = Date.now();
    const result = await runCliSubprocess({
      argv: ["auth", "login", "--json"],
      stdin: "open-idle",
    });
    const elapsedMs = Date.now() - startedAt;

    expect(result.exitCode).toBe(ExitCode.Usage);
    expect(result.stdout).toBe("");
    expect(elapsedMs).toBeLessThan(9_000);
    const parsed = JSON.parse(result.stderr);
    expect(parsed.error.code).toBe("invalid_input");
    expect(parsed.error.message).toContain("Timed out waiting for input");
  }, 15_000);

  test("auth login fails fast when stdin sends partial bytes and stays open without EOF", async () => {
    const startedAt = Date.now();
    const result = await runCliSubprocess({
      argv: ["auth", "login", "--json"],
      stdin: { partialThenIdle: "cap-api-partial" },
    });
    const elapsedMs = Date.now() - startedAt;

    expect(result.exitCode).toBe(ExitCode.Usage);
    expect(result.stdout).toBe("");
    expect(elapsedMs).toBeLessThan(9_000);
    const parsed = JSON.parse(result.stderr);
    expect(parsed.error.code).toBe("invalid_input");
    expect(parsed.error.message).toContain("Timed out waiting for input");
  }, 15_000);

  test("auth login reports keychain_unavailable when keychain is disabled in subprocess", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: ["auth", "login", "--json"],
      stdin: `${server.validToken}\n`,
      env: {
        CAPACITIES_API_URL: server.url,
      },
    });

    expect(result.exitCode).toBe(ExitCode.General);
    expect(result.stdout).toBe("");
    const parsed = JSON.parse(result.stderr);
    expect(parsed.error.code).toBe("keychain_unavailable");
    expect(parsed.error.hint).toContain("CAPACITIES_API_TOKEN");
  });

  test("auth status succeeds, rejects invalid/missing tokens, and rejects malformed /space in subprocess", async () => {
    const server = startServer();

    const ok = await runCliSubprocess({
      argv: ["auth", "status", "--json"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(ok.exitCode).toBe(ExitCode.Success);
    expect(ok.stderr).toBe("");
    expect(JSON.parse(ok.stdout)).toEqual({
      source: "env",
      space: { id: SPACE_FIXTURE.id, title: SPACE_FIXTURE.title },
    });

    const invalid = await runCliSubprocess({
      argv: ["auth", "status", "--json"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: "cap-api-bad-subproc-token",
      },
    });
    expect(invalid.exitCode).toBe(ExitCode.Auth);
    expect(invalid.stdout).toBe("");
    expect(invalid.stderr).not.toContain("bad-subproc-token");
    expect(JSON.parse(invalid.stderr).error.code).toBe("not_authenticated");

    const missing = await runCliSubprocess({
      argv: ["auth", "status", "--json"],
      env: {
        CAPACITIES_API_URL: server.url,
      },
    });
    expect(missing.exitCode).toBe(ExitCode.Auth);
    expect(missing.stdout).toBe("");
    expect(JSON.parse(missing.stderr).error.code).toBe("auth_required");

    const badServer = startServer({ space: { id: "not-a-uuid", title: "Unexpected" } });
    const malformed = await runCliSubprocess({
      argv: ["auth", "status", "--json"],
      env: {
        CAPACITIES_API_URL: badServer.url,
        CAPACITIES_API_TOKEN: badServer.validToken,
      },
    });
    expect(malformed.exitCode).toBe(ExitCode.General);
    expect(malformed.stdout).toBe("");
    const lastLine = malformed.stderr.trim().split("\n").at(-1) ?? "";
    expect(JSON.parse(lastLine).error.code).toBe("api_error");
  });

  test("auth logout reports keychain_unavailable when keychain is disabled in subprocess", async () => {
    const result = await runCliSubprocess({
      argv: ["auth", "logout", "--json"],
    });

    expect(result.exitCode).toBe(ExitCode.General);
    expect(result.stdout).toBe("");
    const parsed = JSON.parse(result.stderr);
    expect(parsed.error.code).toBe("keychain_unavailable");
    expect(parsed.error.hint).toContain("CAPACITIES_API_TOKEN");
  });
});
