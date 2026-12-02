import { describe, expect, test } from "bun:test";
import { PUBLIC_API_VERSION } from "@capacities/api";
import { MemoryTokenStore } from "../../auth/token-store";
import { NON_AFFILIATION_NOTICE } from "../../cli/constants";
import { runCli } from "../../cli/run";
import type { Runtime } from "../../cli/runtime";
import { ExitCode } from "../../core/exit-codes";
import { CLI_VERSION, SDK_VERSION } from "../../version";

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

describe("version command (in-process)", () => {
  test("returns CLI, API, SDK, runtime, and platform metadata in JSON mode offline", async () => {
    const ctx = createInProcessRuntime();
    const exitCode = await runCli(["version"], ctx.runtime);

    expect(exitCode).toBe(ExitCode.Success);
    expect(ctx.stderr()).toBe("");
    expect(JSON.parse(ctx.stdout())).toEqual({
      version: CLI_VERSION,
      apiVersion: PUBLIC_API_VERSION,
      sdkVersion: SDK_VERSION,
      runtime: `bun ${Bun.version}`,
      platform: `${process.platform}-${process.arch}`,
    });
  });

  test("renders readable details and the non-affiliation notice in --pretty mode", async () => {
    const ctx = createInProcessRuntime();
    const exitCode = await runCli(["version", "--pretty"], ctx.runtime);

    expect(exitCode).toBe(ExitCode.Success);
    expect(ctx.stderr()).toBe("");
    expect(ctx.stdout()).toContain(CLI_VERSION);
    expect(ctx.stdout()).toContain(PUBLIC_API_VERSION);
    expect(ctx.stdout()).toContain(SDK_VERSION);
    expect(ctx.stdout()).toContain(`bun ${Bun.version}`);
    expect(ctx.stdout()).toContain(`${process.platform}-${process.arch}`);
    expect(ctx.stdout()).toContain(NON_AFFILIATION_NOTICE);
  });
});
