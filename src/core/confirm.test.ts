import { describe, expect, test } from "bun:test";
import { buildCommandWithYes, confirmDestructiveAction } from "./confirm";
import { createDryRunResult, DryRunInterrupt } from "./dry-run";
import { CliError } from "./errors";
import { ExitCode } from "./exit-codes";
import type { InputStream, OutputStream } from "./io";

function createStreams(options: { stdinTTY: boolean; stderrTTY: boolean; answer?: string }) {
  const stderrChunks: string[] = [];
  const prompts: string[] = [];
  const stderr: OutputStream = {
    isTTY: options.stderrTTY,
    write: (text) => stderrChunks.push(text),
  };
  const stdin: InputStream = {
    isTTY: options.stdinTTY,
    readAll: async () => "",
    readSecret: async () => {
      throw new Error("unexpected readSecret");
    },
    readLine: async (prompt) => {
      prompts.push(prompt);
      return options.answer ?? "";
    },
  };
  return { stdin, stderr, prompts, stderrText: () => stderrChunks.join("") };
}

async function captureError(action: () => unknown): Promise<CliError> {
  try {
    await action();
  } catch (error) {
    if (error instanceof CliError) return error;
    throw error;
  }
  throw new Error("expected a CliError");
}

describe("confirmDestructiveAction", () => {
  test("passes without prompting when --yes is set", async () => {
    const { stdin, stderr, prompts } = createStreams({ stdinTTY: false, stderrTTY: false });

    await confirmDestructiveAction({
      yes: true,
      argv: ["object", "delete", "123", "--yes"],
      prompt: "Delete object 123?",
      stdin,
      stderr,
    });

    expect(prompts).toEqual([]);
  });

  test("fails with confirmation_required and nextSteps when stdin is not a terminal", async () => {
    const { stdin, stderr, prompts } = createStreams({ stdinTTY: false, stderrTTY: true });

    const error = await captureError(() =>
      confirmDestructiveAction({
        yes: false,
        argv: ["object", "delete", "123", "--title", "My Note"],
        prompt: "Delete object 123?",
        stdin,
        stderr,
        platform: "darwin",
      }),
    );

    expect(prompts).toEqual([]);
    expect(error.code).toBe("confirmation_required");
    expect(error.exitCode).toBe(ExitCode.ConfirmationRequired);
    expect(error.details).toEqual({
      argv: ["capacities", "object", "delete", "123", "--title", "My Note", "--yes"],
      shell: "posix",
    });
    expect(error.nextSteps).toEqual([
      {
        command: "capacities object delete 123 --title 'My Note' --yes",
        description: "Run the command again with confirmation.",
      },
    ]);
  });

  test("prompts in a terminal and proceeds when answered yes", async () => {
    const { stdin, stderr, prompts } = createStreams({
      stdinTTY: true,
      stderrTTY: true,
      answer: "y",
    });

    await confirmDestructiveAction({
      yes: false,
      argv: ["object", "delete", "123"],
      prompt: "Delete object 123?",
      stdin,
      stderr,
    });

    expect(prompts).toEqual(["Delete object 123? [y/N] "]);
  });

  test("prompts in a terminal and fails with confirmation_required when declined", async () => {
    const { stdin, stderr } = createStreams({
      stdinTTY: true,
      stderrTTY: true,
      answer: "n",
    });

    const error = await captureError(() =>
      confirmDestructiveAction({
        yes: false,
        argv: ["object", "delete", "123"],
        prompt: "Delete object 123?",
        stdin,
        stderr,
      }),
    );

    expect(error.code).toBe("confirmation_required");
    expect(error.exitCode).toBe(ExitCode.ConfirmationRequired);
    expect(error.nextSteps?.[0]?.command).toBe("capacities object delete 123 --yes");
  });

  test("quotes shell metacharacters safely for POSIX and PowerShell and inserts --yes before --", () => {
    expect(buildCommandWithYes(["object", "delete", "it's here"], "capacities", "darwin")).toBe(
      "capacities object delete 'it'\\''s here' --yes",
    );
    expect(
      buildCommandWithYes(["object", "delete", "--", "-weird-id"], "capacities", "linux"),
    ).toBe("capacities object delete --yes -- -weird-id");
    expect(buildCommandWithYes(["object", "delete", "it's here"], "capacities", "win32")).toBe(
      "capacities object delete 'it''s here' --yes",
    );
    expect(buildCommandWithYes(["object", "delete", "it\u2019s"], "capacities", "win32")).toBe(
      "capacities object delete 'it\u2019\u2019s' --yes",
    );
    expect(buildCommandWithYes(["object", "delete", "$(whoami)"], "capacities", "win32")).toBe(
      "capacities object delete '$(whoami)' --yes",
    );
    expect(buildCommandWithYes(["object", "delete", "%USERNAME%"], "capacities", "win32")).toBe(
      "capacities object delete '%USERNAME%' --yes",
    );
  });
});

describe("dry run", () => {
  test("creates a dry-run result with redacted authorization header and tokens", () => {
    const result = createDryRunResult({
      method: "delete",
      url: "https://api.capacities.io/object",
      query: { id: "abc" },
      body: { note: "cap-api-secret123" },
      headers: {
        Authorization: "Bearer cap-api-secret123",
        "X-Capacities-Api-Version": "1.0.0",
      },
    });

    expect(result).toEqual({
      dryRun: true,
      request: {
        method: "DELETE",
        url: "https://api.capacities.io/object",
        query: { id: "abc" },
        body: { note: "cap-api-***" },
        headers: {
          Authorization: "Bearer cap-api-***",
          "X-Capacities-Api-Version": "1.0.0",
        },
      },
    });
    expect(JSON.stringify(result)).not.toContain("secret123");
  });

  test("redacts non-cap-api bearer tokens, non-bearer headers, and malformed bearer values", () => {
    const otherBearer = createDryRunResult({
      method: "post",
      url: "https://api.capacities.io/object",
      headers: { Authorization: "Bearer custom-secret-value" },
    });
    expect(otherBearer.request.headers.Authorization).toBe("Bearer ***");

    const nonBearer = createDryRunResult({
      method: "post",
      url: "https://api.capacities.io/object",
      headers: { Authorization: "Basic dXNlcjpwYXNz" },
    });
    expect(nonBearer.request.headers.Authorization).toBe("***");

    const emptyBearer = createDryRunResult({
      method: "post",
      url: "https://api.capacities.io/object",
      headers: { Authorization: "Bearer   " },
    });
    expect(emptyBearer.request.headers.Authorization).toBe("***");

    const multilineBearer = createDryRunResult({
      method: "post",
      url: "https://api.capacities.io/object",
      headers: { Authorization: "Bearer cap-api-abc\ndef" },
    });
    expect(multilineBearer.request.headers.Authorization).toBe("***");
  });

  test("fixture destructive command skips execution on dry run and returns DryRunResult", async () => {
    let executed = false;

    const runFixtureDestructive = async (options: { dryRun: boolean; yes: boolean }) => {
      const { stdin, stderr } = createStreams({ stdinTTY: false, stderrTTY: false });
      if (!options.dryRun) {
        await confirmDestructiveAction({
          yes: options.yes,
          argv: ["fixture", "delete", "id-1"],
          prompt: "Delete id-1?",
          stdin,
          stderr,
        });
      }
      try {
        if (options.dryRun) {
          throw new DryRunInterrupt({
            method: "DELETE",
            url: "https://api.capacities.io/object?id=id-1",
            headers: { Authorization: "Bearer cap-api-secret999" },
          });
        }
        executed = true;
        return { changed: true };
      } catch (error) {
        if (error instanceof DryRunInterrupt) {
          return createDryRunResult(error.request);
        }
        throw error;
      }
    };

    const result = await runFixtureDestructive({ dryRun: true, yes: false });

    expect(executed).toBeFalse();
    expect(result).toEqual({
      dryRun: true,
      request: {
        method: "DELETE",
        url: "https://api.capacities.io/object?id=id-1",
        headers: { Authorization: "Bearer cap-api-***" },
      },
    });
  });
});
