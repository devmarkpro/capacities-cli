import { describe, expect, test } from "bun:test";
import { SPACE_FIXTURE } from "../../../test/fixtures/api";
import {
  KeychainAccessError,
  MemoryTokenStore,
  UnavailableTokenStore,
} from "../../auth/token-store";
import { runCli } from "../../cli/program";
import type { FetchLike, Runtime, TokenStore } from "../../cli/runtime";
import { ExitCode } from "../../core/exit-codes";
import { maskUrlCredentials } from "../../core/redact";
import { CLI_VERSION } from "../../version";
import { DOCTOR_COMMANDS } from "./index";

class AccessDeniedTokenStore implements TokenStore {
  async get(): Promise<string | undefined> {
    throw new KeychainAccessError("Keychain is locked.");
  }

  async set(): Promise<void> {
    throw new KeychainAccessError("Keychain is locked.");
  }

  async delete(): Promise<boolean> {
    throw new KeychainAccessError("Keychain is locked.");
  }
}

function createInProcessRuntime(options: {
  env?: Record<string, string | undefined>;
  tokenStore?: TokenStore;
  fetch?: FetchLike;
}) {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const runtime: Runtime = {
    env: options.env ?? {},
    stdout: { isTTY: false, write: (text) => stdoutChunks.push(text) },
    stderr: { isTTY: false, write: (text) => stderrChunks.push(text) },
    stdin: {
      isTTY: false,
      readAll: async () => "",
      readSecret: async () => "",
      readLine: async () => "",
    },
    fetch: options.fetch ?? (async () => new Response("{}")),
    tokenStore: options.tokenStore ?? new MemoryTokenStore(),
    readFile: async () => {
      throw new Error("readFile not used");
    },
  };

  return {
    runtime,
    stdout: () => stdoutChunks.join(""),
    stderr: () => stderrChunks.join(""),
  };
}

describe("doctor command (in-process unit tests)", () => {
  test("reports available keychain token when CAPACITIES_API_TOKEN is unset", async () => {
    const store = new MemoryTokenStore("cap-api-keychain-secret-111");
    const ctx = createInProcessRuntime({ tokenStore: store });

    const code = await runCli({
      argv: ["doctor", "--json"],
      version: CLI_VERSION,
      commands: DOCTOR_COMMANDS,
      runtime: ctx.runtime,
    });

    expect(code).toBe(ExitCode.Success);
    expect(ctx.stderr()).toBe("");
    expect(ctx.stdout()).not.toContain("keychain-secret-111");
    const report = JSON.parse(ctx.stdout());
    expect(report.ok).toBeTrue();
    expect(report.keychain).toEqual({ status: "available", hasToken: true });
    expect(report.auth).toEqual({ source: "keychain", tokenPrefix: "cap-api-***" });
    expect(report.api).toEqual({ checked: false });
    expect(report.nextSteps).toEqual([]);
  });

  test("prefers CAPACITIES_API_TOKEN over stored keychain token without leaking either secret", async () => {
    const store = new MemoryTokenStore("cap-api-keychain-secret-222");
    const ctx = createInProcessRuntime({
      env: { CAPACITIES_API_TOKEN: "cap-api-env-secret-333" },
      tokenStore: store,
    });

    const code = await runCli({
      argv: ["doctor", "--json"],
      version: CLI_VERSION,
      commands: DOCTOR_COMMANDS,
      runtime: ctx.runtime,
    });

    expect(code).toBe(ExitCode.Success);
    expect(ctx.stderr()).toBe("");
    expect(ctx.stdout()).not.toContain("keychain-secret-222");
    expect(ctx.stdout()).not.toContain("env-secret-333");
    const report = JSON.parse(ctx.stdout());
    expect(report.ok).toBeTrue();
    expect(report.auth).toEqual({ source: "env", tokenPrefix: "cap-api-***" });
    const authCheck = report.checks.find((c: { id: string }) => c.id === "auth");
    expect(authCheck.message).toContain("overrides stored keychain token");
  });

  test("handles UnavailableTokenStore with CAPACITIES_API_TOKEN cleanly (warn on keychain, ok: true)", async () => {
    const ctx = createInProcessRuntime({
      env: { CAPACITIES_API_TOKEN: "cap-api-headless-secret-444" },
      tokenStore: new UnavailableTokenStore(),
    });

    const code = await runCli({
      argv: ["doctor", "--json"],
      version: CLI_VERSION,
      commands: DOCTOR_COMMANDS,
      runtime: ctx.runtime,
    });

    expect(code).toBe(ExitCode.Success);
    expect(ctx.stdout()).not.toContain("headless-secret-444");
    const report = JSON.parse(ctx.stdout());
    expect(report.ok).toBeTrue();
    expect(report.keychain).toEqual({ status: "unavailable" });
    const keychainCheck = report.checks.find((c: { id: string }) => c.id === "keychain");
    expect(keychainCheck.status).toBe("warn");
  });

  test("handles KeychainAccessError as fail without env token and warn with env token", async () => {
    const noEnv = createInProcessRuntime({ tokenStore: new AccessDeniedTokenStore() });
    const noEnvCode = await runCli({
      argv: ["doctor", "--json"],
      version: CLI_VERSION,
      commands: DOCTOR_COMMANDS,
      runtime: noEnv.runtime,
    });

    expect(noEnvCode).toBe(ExitCode.Success);
    const noEnvReport = JSON.parse(noEnv.stdout());
    expect(noEnvReport.ok).toBeFalse();
    expect(noEnvReport.keychain).toEqual({ status: "access_denied" });
    expect(noEnvReport.auth).toEqual({ source: "none" });
    expect(noEnvReport.checks.find((c: { id: string }) => c.id === "keychain").status).toBe("fail");
    expect(noEnvReport.checks.find((c: { id: string }) => c.id === "auth").status).toBe("fail");
    expect(noEnvReport.nextSteps.length).toBeGreaterThan(0);

    const withEnv = createInProcessRuntime({
      env: { CAPACITIES_API_TOKEN: "cap-api-fallback-555" },
      tokenStore: new AccessDeniedTokenStore(),
    });
    const withEnvCode = await runCli({
      argv: ["doctor", "--json"],
      version: CLI_VERSION,
      commands: DOCTOR_COMMANDS,
      runtime: withEnv.runtime,
    });

    expect(withEnvCode).toBe(ExitCode.Success);
    const withEnvReport = JSON.parse(withEnv.stdout());
    expect(withEnvReport.ok).toBeTrue();
    expect(withEnvReport.keychain).toEqual({ status: "access_denied" });
    expect(withEnvReport.checks.find((c: { id: string }) => c.id === "keychain").status).toBe(
      "warn",
    );
    expect(withEnvReport.checks.find((c: { id: string }) => c.id === "auth").status).toBe("pass");
  });

  test("redacts non-standard tokens in both env and keychain even if echoed by API errors", async () => {
    const nonStandardSecret = "opaque-secret-token-999";
    const ctx = createInProcessRuntime({
      tokenStore: new MemoryTokenStore(nonStandardSecret),
      fetch: async () =>
        Response.json(
          { code: "cap_not_authenticated", message: `Rejected ${nonStandardSecret}` },
          { status: 401 },
        ),
    });

    const code = await runCli({
      argv: ["doctor", "--check-api", "--json"],
      version: CLI_VERSION,
      commands: DOCTOR_COMMANDS,
      runtime: ctx.runtime,
    });

    expect(code).toBe(ExitCode.Success);
    expect(ctx.stdout()).not.toContain(nonStandardSecret);
    expect(ctx.stderr()).not.toContain(nonStandardSecret);
    const report = JSON.parse(ctx.stdout());
    expect(report.ok).toBeFalse();
    expect(report.auth).toEqual({ source: "keychain", tokenPrefix: "***" });
    expect(report.api.errorCode).toBe("not_authenticated");
  });

  test("masks embedded URL userinfo credentials in apiUrl.value, offline errors, and network failures", async () => {
    expect(maskUrlCredentials("https://alice:s3cr3t@api.example.com")).toBe(
      "https://***@api.example.com",
    );
    expect(maskUrlCredentials("https://alice:p@ss@api.example.com")).toBe(
      "https://***@api.example.com",
    );
    expect(maskUrlCredentials("https://api.example.com/@handle")).toBe(
      "https://api.example.com/@handle",
    );

    const insecureCtx = createInProcessRuntime({
      env: {
        CAPACITIES_API_URL: "http://alice:p@ss@example.com",
        CAPACITIES_API_TOKEN: "cap-api-valid",
      },
    });
    await runCli({
      argv: ["doctor", "--json"],
      version: CLI_VERSION,
      commands: DOCTOR_COMMANDS,
      runtime: insecureCtx.runtime,
    });
    expect(insecureCtx.stdout()).not.toContain("alice");
    expect(insecureCtx.stdout()).not.toContain("p@ss");
    expect(insecureCtx.stderr()).not.toContain("alice");
    expect(insecureCtx.stderr()).not.toContain("p@ss");
    const insecureReport = JSON.parse(insecureCtx.stdout());
    expect(insecureReport.ok).toBeFalse();
    expect(insecureReport.apiUrl).toEqual({
      value: "http://***@example.com",
      source: "env",
      valid: false,
    });

    const networkErrCtx = createInProcessRuntime({
      env: {
        CAPACITIES_API_URL: "https://bob:topsecret@API.EXAMPLE.COM:443",
        CAPACITIES_API_TOKEN: "cap-api-valid",
      },
      fetch: async (input) => {
        throw new Error(`connect failed for ${String(input)}`);
      },
    });
    await runCli({
      argv: ["doctor", "--check-api", "--json"],
      version: CLI_VERSION,
      commands: DOCTOR_COMMANDS,
      runtime: networkErrCtx.runtime,
    });
    expect(networkErrCtx.stdout()).not.toContain("bob");
    expect(networkErrCtx.stdout()).not.toContain("topsecret");
    expect(networkErrCtx.stderr()).not.toContain("bob");
    expect(networkErrCtx.stderr()).not.toContain("topsecret");
    const networkReport = JSON.parse(networkErrCtx.stdout());
    expect(networkReport.ok).toBeFalse();
    expect(networkReport.apiUrl.value).toBe("https://***@API.EXAMPLE.COM:443");
    expect(networkReport.api.errorCode).toBe("network_error");
  });

  test("masks embedded URL credentials across API errors, cliError.nextSteps path, and warning output", async () => {
    const authErrCtx = createInProcessRuntime({
      env: {
        CAPACITIES_API_URL: "https://bob:topsecret@API.EXAMPLE.COM:443",
        CAPACITIES_API_TOKEN: "cap-api-valid",
      },
      fetch: async () =>
        Response.json(
          {
            code: "cap_not_authenticated",
            message: "Rejected at https://bob:topsecret@api.example.com/space",
            details: { endpoint: "https://bob:topsecret@API.EXAMPLE.COM:443/space" },
          },
          { status: 401 },
        ),
    });

    const authErrCode = await runCli({
      argv: ["doctor", "--check-api", "--json"],
      version: CLI_VERSION,
      commands: DOCTOR_COMMANDS,
      runtime: authErrCtx.runtime,
    });

    expect(authErrCode).toBe(ExitCode.Success);
    expect(authErrCtx.stdout()).not.toContain("bob");
    expect(authErrCtx.stdout()).not.toContain("topsecret");
    expect(authErrCtx.stderr()).not.toContain("bob");
    expect(authErrCtx.stderr()).not.toContain("topsecret");
    const authErrReport = JSON.parse(authErrCtx.stdout());
    expect(authErrReport.ok).toBeFalse();
    expect(authErrReport.api.errorCode).toBe("not_authenticated");
    expect(authErrReport.nextSteps).toEqual([
      {
        command: "capacities auth login",
        description: "Store a valid Capacities API token in the OS keychain.",
      },
    ]);
    const apiCheck = authErrReport.checks.find((c: { id: string }) => c.id === "api");
    expect(apiCheck.message).toContain("https://***@api.example.com/space");
    expect(apiCheck.details.apiDetails.endpoint).toBe("https://***@API.EXAMPLE.COM:443/space");

    const warningCtx = createInProcessRuntime({
      env: {
        CAPACITIES_API_URL: "https://bob:topsecret@API.EXAMPLE.COM:443",
        CAPACITIES_API_TOKEN: "cap-api-valid",
      },
      fetch: async () => Response.json({ unexpected: true }, { status: 200 }),
    });

    const warningCode = await runCli({
      argv: ["doctor", "--check-api", "--json"],
      version: CLI_VERSION,
      commands: DOCTOR_COMMANDS,
      runtime: warningCtx.runtime,
    });

    expect(warningCode).toBe(ExitCode.Success);
    expect(warningCtx.stdout()).not.toContain("bob");
    expect(warningCtx.stdout()).not.toContain("topsecret");
    expect(warningCtx.stderr()).not.toContain("bob");
    expect(warningCtx.stderr()).not.toContain("topsecret");
    const stderrWarning = JSON.parse(warningCtx.stderr().trim());
    expect(stderrWarning.warning.code).toBe("response_schema_mismatch");
  });

  test("renders --pretty checklists for healthy offline, reachable API, and unhealthy states", async () => {
    const offlineHealthy = createInProcessRuntime({
      tokenStore: new MemoryTokenStore("cap-api-keychain-secret-pretty"),
    });
    expect(
      await runCli({
        argv: ["doctor", "--pretty"],
        version: CLI_VERSION,
        commands: DOCTOR_COMMANDS,
        runtime: offlineHealthy.runtime,
      }),
    ).toBe(ExitCode.Success);
    expect(offlineHealthy.stdout()).toContain("Status    OK");
    expect(offlineHealthy.stdout()).toContain("[PASS]");
    expect(offlineHealthy.stdout()).toContain("[SKIP]");
    expect(offlineHealthy.stdout()).toContain("skipped (offline)");
    expect(offlineHealthy.stdout()).toContain("keychain (cap-api-***");
    expect(offlineHealthy.stdout()).not.toContain("keychain-secret-pretty");

    const apiHealthy = createInProcessRuntime({
      env: { CAPACITIES_API_TOKEN: "cap-api-env-pretty" },
      fetch: async () => Response.json(SPACE_FIXTURE, { status: 200 }),
    });
    expect(
      await runCli({
        argv: ["doctor", "--check-api", "--pretty"],
        version: CLI_VERSION,
        commands: DOCTOR_COMMANDS,
        runtime: apiHealthy.runtime,
      }),
    ).toBe(ExitCode.Success);
    expect(apiHealthy.stdout()).toContain(`reachable (${SPACE_FIXTURE.title})`);
    expect(apiHealthy.stdout()).not.toContain("env-pretty");

    const unhealthy = createInProcessRuntime({
      env: { CAPACITIES_API_URL: "http://insecure.example.com" },
      tokenStore: new UnavailableTokenStore(),
    });
    expect(
      await runCli({
        argv: ["doctor", "--check-api", "--pretty"],
        version: CLI_VERSION,
        commands: DOCTOR_COMMANDS,
        runtime: unhealthy.runtime,
      }),
    ).toBe(ExitCode.Success);
    expect(unhealthy.stdout()).toContain("Issues found");
    expect(unhealthy.stdout()).toContain("[FAIL]");
    expect(unhealthy.stdout()).toContain("[WARN]");
    expect(unhealthy.stdout()).toContain("[SKIP]");
    expect(unhealthy.stdout()).toContain("Hint:");
    expect(unhealthy.stdout()).toContain("Next steps:");
    expect(unhealthy.stdout()).toContain("capacities auth login");
  });

  test("handles --check-api 200, 403 scope_insufficient, 429 rate_limited, skipped prerequisites, and unexpected store errors", async () => {
    const okCtx = createInProcessRuntime({
      env: { CAPACITIES_API_TOKEN: "cap-api-ok-200" },
      fetch: async () => Response.json(SPACE_FIXTURE, { status: 200 }),
    });
    expect(
      await runCli({
        argv: ["doctor", "--check-api", "--json"],
        version: CLI_VERSION,
        commands: DOCTOR_COMMANDS,
        runtime: okCtx.runtime,
      }),
    ).toBe(ExitCode.Success);
    const okReport = JSON.parse(okCtx.stdout());
    expect(okReport.ok).toBeTrue();
    expect(okReport.api).toEqual({
      checked: true,
      reachable: true,
      space: { id: SPACE_FIXTURE.id, title: SPACE_FIXTURE.title },
    });

    const scopeCtx = createInProcessRuntime({
      env: { CAPACITIES_API_TOKEN: "cap-api-scope-403" },
      fetch: async () =>
        Response.json(
          {
            code: "cap_scope_insufficient",
            message: "Missing read scope",
            details: { missingScopes: ["space:read"] },
          },
          { status: 403 },
        ),
    });
    expect(
      await runCli({
        argv: ["doctor", "--check-api", "--json"],
        version: CLI_VERSION,
        commands: DOCTOR_COMMANDS,
        runtime: scopeCtx.runtime,
      }),
    ).toBe(ExitCode.Success);
    const scopeReport = JSON.parse(scopeCtx.stdout());
    expect(scopeReport.ok).toBeFalse();
    expect(scopeReport.api.errorCode).toBe("scope_insufficient");
    expect(scopeReport.nextSteps).toContainEqual({
      command: "capacities auth login",
      description: "Replace the invalid or insufficient API token.",
    });

    let fetchCalls = 0;
    const rateCtx = createInProcessRuntime({
      env: { CAPACITIES_API_TOKEN: "cap-api-rate-429" },
      fetch: async () => {
        fetchCalls++;
        return Response.json(
          { code: "cap_rate_limit_exceeded", message: "Too many requests" },
          { status: 429, headers: { RateLimit: "limit=10, remaining=0, reset=30" } },
        );
      },
    });
    expect(
      await runCli({
        argv: ["doctor", "--check-api", "--json"],
        version: CLI_VERSION,
        commands: DOCTOR_COMMANDS,
        runtime: rateCtx.runtime,
      }),
    ).toBe(ExitCode.Success);
    expect(fetchCalls).toBe(1);
    const rateReport = JSON.parse(rateCtx.stdout());
    expect(rateReport.ok).toBeFalse();
    expect(rateReport.api).toEqual({
      checked: true,
      reachable: false,
      errorCode: "rate_limited",
      retryable: true,
      retryAfterSeconds: 30,
    });
    expect(rateReport.nextSteps).toContainEqual({
      command: "capacities doctor --check-api",
      description: "Re-run live API diagnostics once the issue is resolved.",
    });

    const skippedCtx = createInProcessRuntime({
      tokenStore: new MemoryTokenStore(),
      fetch: async () => {
        throw new Error("network should not be called when prerequisites fail");
      },
    });
    expect(
      await runCli({
        argv: ["doctor", "--check-api", "--json"],
        version: CLI_VERSION,
        commands: DOCTOR_COMMANDS,
        runtime: skippedCtx.runtime,
      }),
    ).toBe(ExitCode.Success);
    const skippedReport = JSON.parse(skippedCtx.stdout());
    expect(skippedReport.ok).toBeFalse();
    expect(skippedReport.api).toEqual({ checked: false });
    expect(skippedReport.checks.find((c: { id: string }) => c.id === "api").status).toBe("skipped");

    const brokenStore: TokenStore = {
      async get() {
        throw new Error("unexpected keychain failure");
      },
      async set() {},
      async delete() {
        return false;
      },
    };
    const errCtx = createInProcessRuntime({ tokenStore: brokenStore });
    expect(
      await runCli({
        argv: ["doctor", "--json"],
        version: CLI_VERSION,
        commands: DOCTOR_COMMANDS,
        runtime: errCtx.runtime,
      }),
    ).toBe(ExitCode.General);
    const errEnvelope = JSON.parse(errCtx.stderr().trim());
    expect(errEnvelope.error.code).toBe("internal_error");
  });
});
