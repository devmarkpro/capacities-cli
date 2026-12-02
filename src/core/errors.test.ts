import { describe, expect, test } from "bun:test";
import { CliError, ERROR_CODES, type ErrorCode, toCliError } from "./errors";
import { EXIT_CODE_DESCRIPTIONS, ExitCode } from "./exit-codes";

describe("exit codes", () => {
  test("match the table in the cli-errors spec", () => {
    expect(ExitCode).toEqual({
      Success: 0,
      General: 1,
      Usage: 2,
      Auth: 3,
      NotFound: 4,
      RateLimited: 5,
      QuotaReached: 6,
      Network: 7,
      Server: 8,
      ConfirmationRequired: 9,
    });
  });

  test("every exit code has a description", () => {
    for (const code of Object.values(ExitCode)) {
      expect(EXIT_CODE_DESCRIPTIONS[code]).toBeString();
    }
  });

  test("every non-zero exit code is used by at least one error code", () => {
    const used = new Set<number>(Object.values(ERROR_CODES).map((entry) => entry.exitCode));
    for (const code of Object.values(ExitCode).filter((value) => value !== ExitCode.Success)) {
      expect(used.has(code)).toBeTrue();
    }
  });
});

describe("CliError", () => {
  const cases: Array<[ErrorCode, ExitCode, boolean]> = [
    ["usage_error", ExitCode.Usage, false],
    ["invalid_input", ExitCode.Usage, false],
    ["auth_required", ExitCode.Auth, false],
    ["not_authenticated", ExitCode.Auth, false],
    ["scope_insufficient", ExitCode.Auth, false],
    ["not_found", ExitCode.NotFound, false],
    ["rate_limited", ExitCode.RateLimited, true],
    ["quota_reached", ExitCode.QuotaReached, false],
    ["network_error", ExitCode.Network, true],
    ["timeout", ExitCode.Network, true],
    ["server_error", ExitCode.Server, true],
    ["confirmation_required", ExitCode.ConfirmationRequired, false],
    ["internal_error", ExitCode.General, false],
  ];

  test.each(cases)("%s exits with %d and retryable=%p", (code, exitCode, retryable) => {
    const error = new CliError(code, "message");

    expect(error.exitCode).toBe(exitCode);
    expect(error.retryable).toBe(retryable);
  });

  test("payload omits optional fields that are not set", () => {
    expect(new CliError("not_found", "Nope").toPayload()).toEqual({
      code: "not_found",
      message: "Nope",
      exitCode: ExitCode.NotFound,
      retryable: false,
    });
  });

  test("payload includes hint, details and next steps when set", () => {
    const error = new CliError("auth_required", "No token", {
      hint: "Set a token",
      details: { source: "none" },
      nextSteps: [{ command: "capacities auth login", description: "Store a token" }],
    });

    expect(error.toPayload()).toMatchObject({
      hint: "Set a token",
      details: { source: "none" },
      nextSteps: [{ command: "capacities auth login", description: "Store a token" }],
    });
  });
});

describe("toCliError", () => {
  test("keeps a CliError as it is", () => {
    const error = new CliError("timeout", "Too slow");

    expect(toCliError(error)).toBe(error);
  });

  test("wraps anything else as an internal error", () => {
    const error = toCliError(new TypeError("boom"));

    expect(error.code).toBe("internal_error");
    expect(error.exitCode).toBe(ExitCode.General);
    expect(error.message).toContain("boom");
  });
});
