import { afterEach, describe, expect, test } from "bun:test";
import {
  type FakeCapacitiesServer,
  startFakeCapacitiesServer,
} from "../../../test/e2e/fake-server";
import { SPACE_FIXTURE } from "../../../test/fixtures/api";
import { KeychainAccessError, MemoryTokenStore } from "../../auth/token-store";
import { runCli } from "../../cli/run";
import type { Runtime, TokenStore } from "../../cli/runtime";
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

function createInProcessRuntime(options: {
  env?: Record<string, string | undefined>;
  stdinText?: string;
  tokenStore?: TokenStore;
}) {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const runtime: Runtime = {
    env: options.env ?? {},
    stdout: { isTTY: false, write: (text) => stdoutChunks.push(text) },
    stderr: { isTTY: false, write: (text) => stderrChunks.push(text) },
    stdin: {
      isTTY: false,
      readAll: async () => options.stdinText ?? "",
      readSecret: async () => options.stdinText ?? "",
      readLine: async () => options.stdinText ?? "",
    },
    fetch,
    tokenStore: options.tokenStore ?? new MemoryTokenStore(),
    readFile: async () => "",
  };
  return {
    runtime,
    stdout: () => stdoutChunks.join(""),
    stderr: () => stderrChunks.join(""),
  };
}

describe("auth commands (in-process)", () => {
  test("auth login, status, and logout render readable --pretty output", async () => {
    const server = startServer();
    const store = new MemoryTokenStore();

    const loginNew = createInProcessRuntime({
      env: { CAPACITIES_API_URL: server.url },
      stdinText: `${server.validToken}\n`,
      tokenStore: store,
    });
    expect(await runCli(["auth", "login", "--pretty"], loginNew.runtime)).toBe(ExitCode.Success);
    expect(loginNew.stdout()).toContain("Stored token in OS keychain");
    expect(loginNew.stdout()).toContain(SPACE_FIXTURE.title);

    const loginSame = createInProcessRuntime({
      env: { CAPACITIES_API_URL: server.url },
      stdinText: `${server.validToken}\n`,
      tokenStore: store,
    });
    expect(await runCli(["auth", "login", "--pretty"], loginSame.runtime)).toBe(ExitCode.Success);
    expect(loginSame.stdout()).toContain("Token already stored in OS keychain");

    const statusPretty = createInProcessRuntime({
      env: { CAPACITIES_API_URL: server.url },
      tokenStore: store,
    });
    expect(await runCli(["auth", "status", "--pretty"], statusPretty.runtime)).toBe(
      ExitCode.Success,
    );
    expect(statusPretty.stdout()).toContain("keychain");
    expect(statusPretty.stdout()).toContain(SPACE_FIXTURE.id);

    const logoutRemoved = createInProcessRuntime({ tokenStore: store });
    expect(await runCli(["auth", "logout", "--pretty"], logoutRemoved.runtime)).toBe(
      ExitCode.Success,
    );
    expect(logoutRemoved.stdout()).toBe("Removed stored API token.\n");

    const logoutEmpty = createInProcessRuntime({ tokenStore: store });
    expect(await runCli(["auth", "logout", "--pretty"], logoutEmpty.runtime)).toBe(
      ExitCode.Success,
    );
    expect(logoutEmpty.stdout()).toBe("No API token was stored.\n");
  });

  test("auth login rejects empty stdin locally with invalid_input", async () => {
    const ctx = createInProcessRuntime({ stdinText: "   \n" });
    expect(await runCli(["auth", "login"], ctx.runtime)).toBe(ExitCode.Usage);
    expect(ctx.stdout()).toBe("");
    expect(JSON.parse(ctx.stderr()).error.code).toBe("invalid_input");
  });

  test("auth login and logout map KeychainAccessError and preserve unexpected errors", async () => {
    const server = startServer();
    const deniedStore: TokenStore = {
      get: async () => undefined,
      set: async () => {
        throw new KeychainAccessError("Locked keychain");
      },
      delete: async () => {
        throw new KeychainAccessError("Locked keychain");
      },
    };

    const deniedLogin = createInProcessRuntime({
      env: { CAPACITIES_API_URL: server.url },
      stdinText: server.validToken,
      tokenStore: deniedStore,
    });
    expect(await runCli(["auth", "login"], deniedLogin.runtime)).toBe(ExitCode.Auth);
    expect(JSON.parse(deniedLogin.stderr()).error.code).toBe("keychain_access_denied");

    const deniedLogout = createInProcessRuntime({ tokenStore: deniedStore });
    expect(await runCli(["auth", "logout"], deniedLogout.runtime)).toBe(ExitCode.Auth);
    expect(JSON.parse(deniedLogout.stderr()).error.code).toBe("keychain_access_denied");

    const brokenStore: TokenStore = {
      get: async () => {
        throw new Error("boom");
      },
      set: async () => {
        throw new Error("boom");
      },
      delete: async () => {
        throw new Error("boom");
      },
    };
    const brokenLogout = createInProcessRuntime({ tokenStore: brokenStore });
    expect(await runCli(["auth", "logout"], brokenLogout.runtime)).toBe(ExitCode.General);
    expect(JSON.parse(brokenLogout.stderr()).error.code).toBe("internal_error");
  });

  test("auth status rejects malformed /space payload without crashing", async () => {
    const server = startServer({ space: { id: "not-a-uuid", title: 123 } });
    const ctx = createInProcessRuntime({
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });
    expect(await runCli(["auth", "status"], ctx.runtime)).toBe(ExitCode.General);
    const errLine = ctx.stderr().trimEnd().split("\n").at(-1) ?? "";
    expect(JSON.parse(errLine).error.code).toBe("api_error");
  });
});
