import { describe, expect, test } from "bun:test";
import { PUBLIC_API_VERSION } from "@capacities/api";
import { MemoryTokenStore } from "../../auth/token-store";
import { NON_AFFILIATION_NOTICE } from "../../cli/constants";
import { runCli } from "../../cli/run";
import type { Runtime } from "../../cli/runtime";
import { ExitCode } from "../../core/exit-codes";
import { CLI_VERSION } from "../../version";

function createInProcessRuntime() {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const runtime: Runtime = {
    env: {},
    stdout: { isTTY: false, write: (text) => stdoutChunks.push(text) },
    stderr: { isTTY: false, write: (text) => stderrChunks.push(text) },
    stdin: {
      isTTY: false,
      readAll: async () => "",
      readSecret: async () => "",
      readLine: async () => "",
    },
    fetch: async () => new Response("{}"),
    tokenStore: new MemoryTokenStore(),
    readFile: async () => "",
  };
  return {
    runtime,
    stdout: () => stdoutChunks.join(""),
    stderr: () => stderrChunks.join(""),
  };
}

describe("schema command (in-process)", () => {
  test("prints full manifest as JSON and as a readable table in --pretty mode", async () => {
    const jsonCtx = createInProcessRuntime();
    expect(await runCli(["schema"], jsonCtx.runtime)).toBe(ExitCode.Success);
    expect(jsonCtx.stderr()).toBe("");
    const manifest = JSON.parse(jsonCtx.stdout()) as {
      version: string;
      apiVersion: string;
      notice: string;
      commands: Array<{ name: string }>;
    };
    expect(manifest.version).toBe(CLI_VERSION);
    expect(manifest.apiVersion).toBe(PUBLIC_API_VERSION);
    expect(manifest.notice).toBe(NON_AFFILIATION_NOTICE);
    expect(manifest.commands.some((cmd) => cmd.name === "space get")).toBe(true);

    const prettyCtx = createInProcessRuntime();
    expect(await runCli(["schema", "--pretty"], prettyCtx.runtime)).toBe(ExitCode.Success);
    expect(prettyCtx.stderr()).toBe("");
    expect(prettyCtx.stdout()).toContain("COMMAND");
    expect(prettyCtx.stdout()).toContain("space get");
    expect(prettyCtx.stdout()).toContain(`capacities ${CLI_VERSION}`);
  });

  test("prints a single command entry in JSON and --pretty mode", async () => {
    const jsonCtx = createInProcessRuntime();
    expect(await runCli(["schema", "space", "get"], jsonCtx.runtime)).toBe(ExitCode.Success);
    expect(jsonCtx.stderr()).toBe("");
    expect(JSON.parse(jsonCtx.stdout()).name).toBe("space get");

    const prettyCtx = createInProcessRuntime();
    expect(await runCli(["schema", "object", "delete", "--pretty"], prettyCtx.runtime)).toBe(
      ExitCode.Success,
    );
    expect(prettyCtx.stderr()).toBe("");
    expect(prettyCtx.stdout()).toContain("object delete");
    expect(prettyCtx.stdout()).toContain("destructive (idempotent)");
  });

  test("suggests same-group or close commands for unknown paths and falls back gracefully", async () => {
    const groupFallbackCtx = createInProcessRuntime();
    expect(await runCli(["schema", "object", "zzzzzz"], groupFallbackCtx.runtime)).toBe(
      ExitCode.Usage,
    );
    expect(groupFallbackCtx.stdout()).toBe("");
    const groupPayload = JSON.parse(groupFallbackCtx.stderr()).error as {
      code: string;
      details: { suggestions: string[] };
      nextSteps?: Array<{ command: string }>;
    };
    expect(groupPayload.code).toBe("usage_error");
    expect(groupPayload.details.suggestions.length).toBeGreaterThan(0);
    expect(groupPayload.nextSteps?.[0]?.command).toStartWith("capacities schema object ");

    const unknownCtx = createInProcessRuntime();
    expect(await runCli(["schema", "totally-unrelated-xyz"], unknownCtx.runtime)).toBe(
      ExitCode.Usage,
    );
    expect(unknownCtx.stdout()).toBe("");
    const unknownPayload = JSON.parse(unknownCtx.stderr()).error as {
      code: string;
      hint: string;
      details: { suggestions: string[] };
    };
    expect(unknownPayload.code).toBe("usage_error");
    expect(unknownPayload.details.suggestions).toEqual([]);
    expect(unknownPayload.hint).toContain("capacities schema");
  });
});
