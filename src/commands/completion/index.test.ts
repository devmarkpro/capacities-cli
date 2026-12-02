import { describe, expect, test } from "bun:test";
import { MemoryTokenStore } from "../../auth/token-store";
import { runCli } from "../../cli/run";
import type { Runtime } from "../../cli/runtime";
import { ExitCode } from "../../core/exit-codes";
import { COMPLETION_SHELLS } from "./generator";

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
    fetch,
    tokenStore: new MemoryTokenStore(),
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

describe("completion command (in-process unit tests)", () => {
  test("writes raw shell script to stdout by default for all supported shells", async () => {
    for (const shell of COMPLETION_SHELLS) {
      const ctx = createInProcessRuntime();
      const code = await runCli(["completion", shell], ctx.runtime);

      expect(code).toBe(ExitCode.Success);
      expect(ctx.stderr()).toBe("");
      expect(ctx.stdout().endsWith("\n")).toBeTrue();
      expect(ctx.stdout()).toContain("doctor");
      expect(() => JSON.parse(ctx.stdout())).toThrow();
    }
  });

  test("supports --json envelope, --fields projection, and --fields warning in text mode", async () => {
    const jsonCtx = createInProcessRuntime();
    const jsonCode = await runCli(["completion", "zsh", "--json"], jsonCtx.runtime);
    expect(jsonCode).toBe(ExitCode.Success);
    expect(jsonCtx.stderr()).toBe("");
    const jsonPayload = JSON.parse(jsonCtx.stdout());
    expect(jsonPayload.shell).toBe("zsh");
    expect(jsonPayload.script).toContain("#compdef capacities");

    const fieldsCtx = createInProcessRuntime();
    const fieldsCode = await runCli(
      ["completion", "fish", "--json", "--fields", "shell"],
      fieldsCtx.runtime,
    );
    expect(fieldsCode).toBe(ExitCode.Success);
    expect(fieldsCtx.stderr()).toBe("");
    expect(JSON.parse(fieldsCtx.stdout())).toEqual({ shell: "fish" });

    const textFieldsCtx = createInProcessRuntime();
    const textFieldsCode = await runCli(
      ["completion", "bash", "--fields", "shell"],
      textFieldsCtx.runtime,
    );
    expect(textFieldsCode).toBe(ExitCode.Success);
    expect(textFieldsCtx.stdout()).toContain("_capacities_completions");
    const warning = JSON.parse(textFieldsCtx.stderr().trim());
    expect(warning.warning.code).toBe("fields_ignored_in_text_mode");
  });

  test("rejects unknown shell with invalid_input and exit code 2", async () => {
    const ctx = createInProcessRuntime();
    const code = await runCli(["completion", "tcsh"], ctx.runtime);

    expect(code).toBe(ExitCode.Usage);
    expect(ctx.stdout()).toBe("");
    const errPayload = JSON.parse(ctx.stderr().trim());
    expect(errPayload.error.code).toBe("invalid_input");
  });
});
