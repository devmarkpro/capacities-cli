import { describe, expect, test } from "bun:test";
import { resolveOutputMode, resolveTimeoutMs, shouldUseColor } from "./context";
import { CliError } from "./errors";

const terminal = { isTTY: true, write: () => {} };
const pipe = { isTTY: false, write: () => {} };

describe("resolveOutputMode", () => {
  test("defaults to JSON", () => {
    expect(resolveOutputMode({})).toBe("json");
  });

  test("--pretty selects text", () => {
    expect(resolveOutputMode({ pretty: true })).toBe("text");
  });

  test("--json selects JSON", () => {
    expect(resolveOutputMode({ json: true })).toBe("json");
  });

  test.each(["json", "ndjson", "text"])("--output %s is accepted", (mode) => {
    expect(resolveOutputMode({ output: mode })).toBe(mode as "json" | "ndjson" | "text");
  });

  test("agreeing options are not a conflict", () => {
    expect(resolveOutputMode({ output: "json", json: true })).toBe("json");
  });

  test("--pretty with --output json is a usage error naming both options", () => {
    expect(() => resolveOutputMode({ pretty: true, output: "json" })).toThrow(
      expect.objectContaining({
        code: "usage_error",
        message: expect.stringMatching(/--output json.*--pretty/),
      }),
    );
  });

  test("an unknown mode is a usage error listing the supported modes", () => {
    try {
      resolveOutputMode({ output: "yaml" });
      throw new Error("expected a CliError");
    } catch (error) {
      expect(error).toBeInstanceOf(CliError);
      expect((error as CliError).code).toBe("usage_error");
      expect((error as CliError).hint).toContain("json, ndjson, text");
    }
  });
});

describe("shouldUseColor", () => {
  test("is off when the stream is not a terminal", () => {
    expect(shouldUseColor(pipe, {})).toBeFalse();
  });

  test("is on in a terminal", () => {
    expect(shouldUseColor(terminal, {})).toBeTrue();
  });

  test("is off with NO_COLOR", () => {
    expect(shouldUseColor(terminal, { NO_COLOR: "1" })).toBeFalse();
  });

  test("ignores an empty NO_COLOR", () => {
    expect(shouldUseColor(terminal, { NO_COLOR: "" })).toBeTrue();
  });

  test("is off with TERM=dumb", () => {
    expect(shouldUseColor(terminal, { TERM: "dumb" })).toBeFalse();
  });
});

describe("resolveTimeoutMs", () => {
  test("defaults to 30 seconds", () => {
    expect(resolveTimeoutMs(undefined)).toBe(30_000);
  });

  test("converts seconds to milliseconds", () => {
    expect(resolveTimeoutMs("2.5")).toBe(2_500);
  });

  test.each(["0", "-1", "abc", "0.0001", "9999999"])("rejects %s", (value) => {
    expect(() => resolveTimeoutMs(value)).toThrow(CliError);
  });
});
