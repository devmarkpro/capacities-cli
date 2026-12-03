import { afterEach, describe, expect, test } from "bun:test";
import { PUBLIC_API_VERSION } from "@capacities/api";
import { NON_AFFILIATION_NOTICE } from "../../src/cli/constants";
import { ExitCode } from "../../src/core/exit-codes";
import { SDK_VERSION } from "../../src/version";
import { SPACE_FIXTURE } from "../fixtures/api";
import { type FakeCapacitiesServer, startFakeCapacitiesServer } from "./fake-server";
import { EXPECTED_CLI_VERSION, runCliSubprocess } from "./runner";

// biome-ignore lint/suspicious/noControlCharactersInRegex: asserting absence of ANSI escape sequences
const ANSI_ESCAPE = /\u001b\[/;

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

describe("doctor command (subprocess e2e)", () => {
  test("runs offline by default with env token and unavailable keychain", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: ["doctor"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(server.requests).toHaveLength(0);
    expect(result.stdout).not.toContain("valid-test-token");

    const report = JSON.parse(result.stdout);
    expect(report.ok).toBeTrue();
    expect(report.version).toBe(EXPECTED_CLI_VERSION);
    expect(report.apiVersion).toBe(PUBLIC_API_VERSION);
    expect(report.sdkVersion).toBe(SDK_VERSION);
    expect(report.runtime).toBe(`bun ${Bun.version}`);
    expect(report.platform).toBe(`${process.platform}-${process.arch}`);
    expect(report.apiUrl).toEqual({
      value: server.url,
      source: "env",
      valid: true,
    });
    expect(report.keychain).toEqual({ status: "unavailable" });
    expect(report.auth).toEqual({ source: "env", tokenPrefix: "cap-api-***" });
    expect(report.api).toEqual({ checked: false });
    expect(report.nextSteps).toEqual([]);
    expect(report.checks.find((c: { id: string }) => c.id === "keychain").status).toBe("warn");
    expect(report.checks.find((c: { id: string }) => c.id === "auth").status).toBe("pass");
    expect(report.checks.find((c: { id: string }) => c.id === "api").status).toBe("skipped");
  });

  test("reports ok: false and remediation when no token is configured", async () => {
    const result = await runCliSubprocess({
      argv: ["doctor", "--json"],
      env: { CAPACITIES_API_URL: undefined },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    const report = JSON.parse(result.stdout);
    expect(report.ok).toBeFalse();
    expect(report.apiUrl).toEqual({
      value: "https://api.capacities.io",
      source: "default",
      valid: true,
    });
    expect(report.auth).toEqual({ source: "none" });
    expect(report.checks.find((c: { id: string }) => c.id === "auth").status).toBe("fail");
    expect(report.nextSteps.length).toBeGreaterThan(0);
    expect(
      report.nextSteps.some(
        (step: { command: string }) => step.command === "capacities auth login",
      ),
    ).toBeTrue();
  });

  test("reports ok: false for insecure or invalid CAPACITIES_API_URL", async () => {
    for (const badUrl of ["http://example.com", "not-a-valid-url"]) {
      const result = await runCliSubprocess({
        argv: ["doctor"],
        env: {
          CAPACITIES_API_URL: badUrl,
          CAPACITIES_API_TOKEN: "cap-api-valid-test-token",
        },
      });

      expect(result.exitCode).toBe(ExitCode.Success);
      expect(result.stderr).toBe("");
      const report = JSON.parse(result.stdout);
      expect(report.ok).toBeFalse();
      expect(report.apiUrl).toEqual({
        value: badUrl,
        source: "env",
        valid: false,
      });
      expect(report.checks.find((c: { id: string }) => c.id === "apiUrl").status).toBe("fail");
      expect(report.nextSteps.length).toBeGreaterThan(0);
      expect(report.nextSteps[0]?.description).toContain("CAPACITIES_API_URL");
    }
  });

  test("masks embedded URL userinfo credentials in apiUrl.value", async () => {
    const result = await runCliSubprocess({
      argv: ["doctor"],
      env: {
        CAPACITIES_API_URL: "https://alice:s3cr3t@api.example.com",
        CAPACITIES_API_TOKEN: "cap-api-valid-test-token",
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(result.stdout).not.toContain("alice");
    expect(result.stdout).not.toContain("s3cr3t");
    const report = JSON.parse(result.stdout);
    expect(report.ok).toBeTrue();
    expect(report.apiUrl).toEqual({
      value: "https://***@api.example.com",
      source: "env",
      valid: true,
    });
  });

  test("renders readable ASCII checklist in --pretty mode without ANSI escapes when piped", async () => {
    const server = startServer();
    const healthy = await runCliSubprocess({
      argv: ["doctor", "--pretty"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(healthy.exitCode).toBe(ExitCode.Success);
    expect(healthy.stderr).toBe("");
    expect(healthy.stdout).not.toMatch(ANSI_ESCAPE);
    expect(healthy.stdout).toContain(EXPECTED_CLI_VERSION);
    expect(healthy.stdout).toContain("[PASS]");
    expect(healthy.stdout).toContain("[WARN]");
    expect(healthy.stdout).toContain("[SKIP]");
    expect(healthy.stdout).toContain(NON_AFFILIATION_NOTICE);

    const unhealthy = await runCliSubprocess({
      argv: ["doctor", "--pretty"],
    });

    expect(unhealthy.exitCode).toBe(ExitCode.Success);
    expect(unhealthy.stderr).toBe("");
    expect(unhealthy.stdout).not.toMatch(ANSI_ESCAPE);
    expect(unhealthy.stdout).toContain("[FAIL]");
    expect(unhealthy.stdout).toContain("Next steps:");
  });

  test("supports --fields projection and still fails with exit code 2 on usage errors", async () => {
    const projected = await runCliSubprocess({
      argv: ["doctor", "--fields", "ok,auth.source,keychain.status"],
      env: { CAPACITIES_API_TOKEN: "cap-api-valid-test-token" },
    });

    expect(projected.exitCode).toBe(ExitCode.Success);
    expect(projected.stderr).toBe("");
    expect(JSON.parse(projected.stdout)).toEqual({
      ok: true,
      keychain: { status: "unavailable" },
      auth: { source: "env" },
    });

    const badFields = await runCliSubprocess({ argv: ["doctor", "--fields", "nope"] });
    expect(badFields.exitCode).toBe(ExitCode.Usage);
    expect(badFields.stdout).toBe("");
    expect(JSON.parse(badFields.stderr).error.code).toBe("usage_error");

    const unknownFlag = await runCliSubprocess({ argv: ["doctor", "--unknown-flag"] });
    expect(unknownFlag.exitCode).toBe(ExitCode.Usage);
    expect(unknownFlag.stdout).toBe("");
    expect(JSON.parse(unknownFlag.stderr).error.code).toBe("usage_error");
  });

  test("--check-api probes GET /space once and reports valid space", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: ["doctor", "--check-api"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.method).toBe("GET");
    expect(server.requests[0]?.pathname).toBe("/space");

    const report = JSON.parse(result.stdout);
    expect(report.ok).toBeTrue();
    expect(report.api).toEqual({
      checked: true,
      reachable: true,
      space: {
        id: SPACE_FIXTURE.id,
        title: SPACE_FIXTURE.title,
      },
    });
    expect(report.checks.find((c: { id: string }) => c.id === "api").status).toBe("pass");
  });

  test("--check-api reports rejected token without leaking the token", async () => {
    const secret = "cap-api-doctor-secret-401";
    const server = startServer({
      handler: () =>
        Response.json(
          { code: "cap_not_authenticated", message: `Invalid token ${secret}` },
          { status: 401 },
        ),
    });

    const result = await runCliSubprocess({
      argv: ["doctor", "--check-api"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: secret,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(result.stdout).not.toContain("doctor-secret-401");
    expect(server.requests).toHaveLength(1);

    const report = JSON.parse(result.stdout);
    expect(report.ok).toBeFalse();
    expect(report.api).toEqual({
      checked: true,
      reachable: false,
      errorCode: "not_authenticated",
      retryable: false,
    });
    expect(report.checks.find((c: { id: string }) => c.id === "api").status).toBe("fail");
    expect(report.nextSteps.length).toBeGreaterThan(0);
  });

  test("--check-api reports HTTP 429 rate limit without retrying", async () => {
    const server = startServer({
      handler: () =>
        Response.json(
          { code: "cap_rate_limit_exceeded", message: "Too many requests." },
          {
            status: 429,
            headers: { RateLimit: "limit=10, remaining=0, reset=42" },
          },
        ),
    });

    const result = await runCliSubprocess({
      argv: ["doctor", "--check-api"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(server.requests).toHaveLength(1);

    const report = JSON.parse(result.stdout);
    expect(report.ok).toBeFalse();
    expect(report.api).toEqual({
      checked: true,
      reachable: false,
      errorCode: "rate_limited",
      retryable: true,
      retryAfterSeconds: 42,
    });
  });

  test("--check-api reports malformed /space payload as api_error", async () => {
    const server = startServer({ space: { id: "not-a-uuid", title: "Unexpected" } });
    const result = await runCliSubprocess({
      argv: ["doctor", "--check-api"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(result.stderr.trim()).warning.code).toBe("response_schema_mismatch");
    const report = JSON.parse(result.stdout);
    expect(report.ok).toBeFalse();
    expect(report.api).toEqual({
      checked: true,
      reachable: false,
      errorCode: "api_error",
      retryable: false,
    });
  });

  test("--check-api reports connection failure as network_error", async () => {
    const result = await runCliSubprocess({
      argv: ["doctor", "--check-api"],
      env: {
        CAPACITIES_API_URL: "http://127.0.0.1:9",
        CAPACITIES_API_TOKEN: "cap-api-valid-test-token",
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    const report = JSON.parse(result.stdout);
    expect(report.ok).toBeFalse();
    expect(report.api).toEqual({
      checked: true,
      reachable: false,
      errorCode: "network_error",
      retryable: true,
    });
    expect(report.nextSteps.length).toBeGreaterThan(0);
    expect(report.nextSteps[0]?.description).toContain("connection");
    expect(report.nextSteps[0]?.description).toContain("CAPACITIES_API_URL");
  });

  test("--check-api skips network request when token or URL prerequisites fail", async () => {
    const server = startServer();

    const missingToken = await runCliSubprocess({
      argv: ["doctor", "--check-api"],
      env: { CAPACITIES_API_URL: server.url },
    });
    expect(missingToken.exitCode).toBe(ExitCode.Success);
    expect(server.requests).toHaveLength(0);
    const missingReport = JSON.parse(missingToken.stdout);
    expect(missingReport.ok).toBeFalse();
    expect(missingReport.api).toEqual({ checked: false });
    expect(missingReport.checks.find((c: { id: string }) => c.id === "api").status).toBe("skipped");

    const invalidUrl = await runCliSubprocess({
      argv: ["doctor", "--check-api"],
      env: {
        CAPACITIES_API_URL: "http://example.com",
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(invalidUrl.exitCode).toBe(ExitCode.Success);
    expect(server.requests).toHaveLength(0);
    const invalidReport = JSON.parse(invalidUrl.stdout);
    expect(invalidReport.ok).toBeFalse();
    expect(invalidReport.api).toEqual({ checked: false });
    expect(invalidReport.checks.find((c: { id: string }) => c.id === "api").status).toBe("skipped");
  });
});
