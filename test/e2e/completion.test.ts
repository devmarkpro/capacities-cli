import { describe, expect, test } from "bun:test";
import { COMPLETION_SHELLS } from "../../src/commands/completion/generator";
import { ExitCode } from "../../src/core/exit-codes";
import { runCliSubprocess } from "./runner";

// biome-ignore lint/suspicious/noControlCharactersInRegex: asserting absence of ANSI escape sequences
const ANSI_ESCAPE = /\u001b\[/;

describe("completion command (subprocess e2e)", () => {
  test("generates raw offline completion scripts for bash, zsh, fish and powershell", async () => {
    const expectations: Record<(typeof COMPLETION_SHELLS)[number], string> = {
      bash: "complete -o default -F _capacities_completions capacities",
      zsh: "#compdef capacities",
      fish: "complete -c capacities -e",
      powershell: "Register-ArgumentCompleter -Native -CommandName 'capacities'",
    };

    for (const shell of COMPLETION_SHELLS) {
      const result = await runCliSubprocess({ argv: ["completion", shell] });

      expect(result.exitCode).toBe(ExitCode.Success);
      expect(result.stderr).toBe("");
      expect(result.stdout).toContain(expectations[shell]);
      expect(result.stdout).toContain("space");
      expect(result.stdout).toContain("completion");
      expect(result.stdout).not.toMatch(ANSI_ESCAPE);
      expect(result.stdout).not.toContain("\r");
      expect(result.stdout.endsWith("\n")).toBeTrue();
    }
  });

  test("completion output is deterministic across runs", async () => {
    const first = await runCliSubprocess({ argv: ["completion", "bash"] });
    const second = await runCliSubprocess({ argv: ["completion", "bash"] });

    expect(first.exitCode).toBe(ExitCode.Success);
    expect(second.exitCode).toBe(ExitCode.Success);
    expect(first.stdout).toBe(second.stdout);
  });

  test("--pretty and --output text match the default raw script output", async () => {
    const defaultRun = await runCliSubprocess({ argv: ["completion", "zsh"] });
    const prettyRun = await runCliSubprocess({ argv: ["completion", "zsh", "--pretty"] });
    const textRun = await runCliSubprocess({ argv: ["completion", "zsh", "--output", "text"] });

    expect(prettyRun.exitCode).toBe(ExitCode.Success);
    expect(prettyRun.stderr).toBe("");
    expect(prettyRun.stdout).toBe(defaultRun.stdout);

    expect(textRun.exitCode).toBe(ExitCode.Success);
    expect(textRun.stderr).toBe("");
    expect(textRun.stdout).toBe(defaultRun.stdout);
  });

  test("honors --json, --output json, --output ndjson, and --fields", async () => {
    const rawRun = await runCliSubprocess({ argv: ["completion", "bash"] });
    for (const flag of [["--json"], ["--output", "json"], ["--output", "ndjson"]] as const) {
      const jsonRun = await runCliSubprocess({ argv: ["completion", "bash", ...flag] });
      expect(jsonRun.exitCode).toBe(ExitCode.Success);
      expect(jsonRun.stderr).toBe("");
      const parsed = JSON.parse(jsonRun.stdout);
      expect(parsed).toEqual({
        shell: "bash",
        script: rawRun.stdout,
      });
    }

    const projected = await runCliSubprocess({
      argv: ["completion", "bash", "--json", "--fields", "shell"],
    });
    expect(projected.exitCode).toBe(ExitCode.Success);
    expect(projected.stderr).toBe("");
    expect(JSON.parse(projected.stdout)).toEqual({ shell: "bash" });
  });

  test("handles --fields in default raw script mode and rejects unknown fields", async () => {
    const rawRun = await runCliSubprocess({ argv: ["completion", "fish"] });
    const validFields = await runCliSubprocess({
      argv: ["completion", "fish", "--fields", "shell"],
    });

    expect(validFields.exitCode).toBe(ExitCode.Success);
    expect(validFields.stdout).toBe(rawRun.stdout);
    const warning = JSON.parse(validFields.stderr.trim());
    expect(warning.warning.code).toBe("fields_ignored_in_text_mode");

    const invalidFields = await runCliSubprocess({
      argv: ["completion", "fish", "--fields", "nope"],
    });
    expect(invalidFields.exitCode).toBe(ExitCode.Usage);
    expect(invalidFields.stdout).toBe("");
    const error = JSON.parse(invalidFields.stderr);
    expect(error.error.code).toBe("usage_error");
    expect(error.error.hint).toContain("shell");
    expect(error.error.hint).toContain("script");
  });

  test("unknown shell fails with invalid_input (exit 2) and lists allowed shells", async () => {
    const result = await runCliSubprocess({ argv: ["completion", "tcsh"] });

    expect(result.exitCode).toBe(ExitCode.Usage);
    expect(result.stdout).toBe("");
    const parsed = JSON.parse(result.stderr);
    expect(parsed.error.code).toBe("invalid_input");
    expect(parsed.error.exitCode).toBe(ExitCode.Usage);
    const issues = parsed.error.details.issues as Array<{ path: string; message: string }>;
    expect(issues.length).toBeGreaterThan(0);
    const joined = issues.map((issue) => issue.message).join(" ");
    for (const shell of COMPLETION_SHELLS) {
      expect(joined).toContain(shell);
    }

    const prettyErr = await runCliSubprocess({ argv: ["completion", "tcsh", "--pretty"] });
    expect(prettyErr.exitCode).toBe(ExitCode.Usage);
    expect(prettyErr.stdout).toBe("");
    expect(prettyErr.stderr).toContain("Error (invalid_input):");
  });

  test("missing shell argument fails with usage_error (exit 2)", async () => {
    const result = await runCliSubprocess({ argv: ["completion"] });

    expect(result.exitCode).toBe(ExitCode.Usage);
    expect(result.stdout).toBe("");
    const parsed = JSON.parse(result.stderr);
    expect(parsed.error.code).toBe("usage_error");
    expect(parsed.error.exitCode).toBe(ExitCode.Usage);
  });
});
