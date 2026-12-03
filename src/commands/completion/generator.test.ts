import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { defineCommand } from "../../cli/command";
import { COMMANDS, GROUP_SUMMARIES } from "../index";
import { COMPLETION_SHELLS, generateCompletionScript } from "./generator";

function optionToken(shell: (typeof COMPLETION_SHELLS)[number], name: string): string {
  return shell === "fish" ? `-l ${name}` : `--${name}`;
}

describe("shell completion generator", () => {
  test("generates deterministic LF-only scripts for every supported shell from the command registry", () => {
    for (const shell of COMPLETION_SHELLS) {
      const first = generateCompletionScript(shell, {
        commands: COMMANDS,
        groupSummaries: GROUP_SUMMARIES,
      });
      const second = generateCompletionScript(shell, {
        commands: [...COMMANDS].reverse(),
        groupSummaries: GROUP_SUMMARIES,
      });

      expect(first.length).toBeGreaterThan(100);
      expect(first).toBe(second);
      expect(first.endsWith("\n")).toBeTrue();
      expect(first).not.toContain("\r");

      // Registered groups, commands, auto-wired flags, global options, and enum values.
      expect(first).toContain("auth");
      expect(first).toContain("blocks");
      expect(first).toContain("media");
      expect(first).toContain("space");
      expect(first).toContain("object");
      expect(first).toContain("objects");
      expect(first).toContain("schema");
      expect(first).toContain("version");
      expect(first).toContain(optionToken(shell, "output"));
      expect(first).toContain(optionToken(shell, "pretty"));
      expect(first).toContain(optionToken(shell, "json"));
      expect(first).toContain(optionToken(shell, "fields"));
      expect(first).toContain(optionToken(shell, "timeout"));
      expect(first).toContain(optionToken(shell, "dry-run"));
      expect(first).toContain(optionToken(shell, "yes"));
      expect(first).toContain(optionToken(shell, "data"));
      expect(first).toContain(optionToken(shell, "no-timestamp"));
      expect(first).toContain("createdAt");
      expect(first).toContain("lastUpdated");
      expect(first).toContain("ndjson");
    }
  });

  test("dynamically reflects added commands, options, enums, and special-character descriptions", () => {
    const syntheticCommand = defineCommand({
      path: ["widget", "inspect"],
      summary: "Inspect a widget's [alpha]: 'beta' \\ gamma state.",
      description: "Inspect a synthetic widget for completion generator verification.",
      effect: "destructive",
      idempotent: false,
      acceptsData: true,
      options: [
        {
          flags: "--format <kind>",
          name: "format",
          description: "Output detail: 'short' or [full] \\ raw.",
          type: "string",
        },
        {
          flags: "--label [text]",
          name: "label",
          description: "Optional label text.",
          type: "string",
        },
        {
          flags: "--pair <first> [second]",
          name: "pair",
          description: "Ordered value pair.",
          type: "string",
        },
      ],
      examples: [{ command: "capacities widget inspect", description: "Run synthetic inspect." }],
      input: z.object({
        format: z.enum(["short", "full"]).optional(),
        label: z.string().optional(),
        pair: z.string().optional(),
      }),
      output: z.object({ changed: z.boolean() }),
      renderText: () => "ok",
      run: async () => ({ changed: true }),
    });

    const commands = [...COMMANDS, syntheticCommand];
    const groupSummaries = {
      ...GROUP_SUMMARIES,
      widget: { summary: "Inspect synthetic widgets: 'test' [group]." },
    };

    for (const shell of COMPLETION_SHELLS) {
      const script = generateCompletionScript(shell, { commands, groupSummaries });
      expect(script).toContain("widget");
      expect(script).toContain("inspect");
      expect(script).toContain(optionToken(shell, "format"));
      expect(script).toContain(optionToken(shell, "label"));
      expect(script).toContain(optionToken(shell, "pair"));
      expect(script).toContain("short");
      expect(script).toContain("full");
      expect(script).toContain(optionToken(shell, "dry-run"));
      expect(script).toContain(optionToken(shell, "yes"));
      expect(script).toContain(optionToken(shell, "data"));
    }

    if (process.platform !== "win32") {
      const bashBin = Bun.which("bash");
      if (bashBin !== null) {
        const bashScript = generateCompletionScript("bash", { commands, groupSummaries });
        const check = Bun.spawnSync([bashBin, "-n"], {
          stdin: new TextEncoder().encode(bashScript),
          stdout: "pipe",
          stderr: "pipe",
        });
        expect(check.exitCode).toBe(0);

        const realBash = generateCompletionScript("bash", {
          commands: COMMANDS,
          groupSummaries: GROUP_SUMMARIES,
        });
        const probe = (wordsExpr: string, cword: number): string[] => {
          const script = `${realBash}\nCOMP_WORDS=(${wordsExpr})\nCOMP_CWORD=${cword}\nCOMPREPLY=()\n_capacities_completions\nprintf '%s\\n' "\${COMPREPLY[@]}"\n`;
          const res = Bun.spawnSync([bashBin, "-c", script], { stdout: "pipe", stderr: "pipe" });
          expect(res.exitCode).toBe(0);
          return new TextDecoder()
            .decode(res.stdout)
            .trim()
            .split(/\r?\n/)
            .filter((line) => line !== "");
        };

        expect(probe('capacities ""', 1)).toEqual([
          "auth",
          "blocks",
          "completion",
          "doctor",
          "media",
          "object",
          "objects",
          "schema",
          "space",
          "version",
        ]);
        expect(probe('capacities blocks ""', 2)).toEqual([
          "append",
          "daily-note-append",
          "delete",
          "update",
        ]);
        expect(probe('capacities media ""', 2)).toEqual(["abort", "upload"]);
        expect(probe('capacities space ""', 2)).toEqual(["get", "structures"]);
        expect(probe('capacities completion ""', 2)).toEqual(["bash", "fish", "powershell", "zsh"]);
        expect(probe('capacities objects time --mode ""', 4)).toEqual(["createdAt", "lastUpdated"]);
        expect(probe('capacities object create --data ""', 4)).toEqual([]);
      }

      const zshBin = Bun.which("zsh");
      if (zshBin !== null) {
        const zshScript = generateCompletionScript("zsh", { commands, groupSummaries });
        const check = Bun.spawnSync([zshBin, "-n"], {
          stdin: new TextEncoder().encode(zshScript),
          stdout: "pipe",
          stderr: "pipe",
        });
        expect(check.exitCode).toBe(0);
      }

      const fishBin = Bun.which("fish");
      if (fishBin !== null) {
        const fishScript = generateCompletionScript("fish", { commands, groupSummaries });
        const check = Bun.spawnSync([fishBin, "-n"], {
          stdin: new TextEncoder().encode(fishScript),
          stdout: "pipe",
          stderr: "pipe",
        });
        expect(check.exitCode).toBe(0);

        const realFish = generateCompletionScript("fish", {
          commands: COMMANDS,
          groupSummaries: GROUP_SUMMARIES,
        });
        const probeFish = (commandLine: string): string[] => {
          const res = Bun.spawnSync(
            [fishBin, "--no-config", "-c", `source; complete -C '${commandLine}'`],
            {
              stdin: new TextEncoder().encode(realFish),
              stdout: "pipe",
              stderr: "pipe",
            },
          );
          expect(res.exitCode).toBe(0);
          return new TextDecoder()
            .decode(res.stdout)
            .trim()
            .split(/\r?\n/)
            .filter((line) => line !== "")
            .map((line) => line.split("\t")[0] ?? "");
        };

        expect(probeFish("capacities ")).toEqual([
          "auth",
          "blocks",
          "completion",
          "doctor",
          "media",
          "object",
          "objects",
          "schema",
          "space",
          "version",
        ]);
        expect(probeFish("capacities blocks ")).toEqual([
          "append",
          "daily-note-append",
          "delete",
          "update",
        ]);
        expect(probeFish("capacities media ")).toEqual(["abort", "upload"]);
        expect(probeFish("capacities space ")).toEqual(["get", "structures"]);
        expect(probeFish("capacities completion ")).toEqual(["bash", "fish", "powershell", "zsh"]);
        expect(probeFish("capacities objects time --mode ")).toEqual(["createdAt", "lastUpdated"]);
      }
    }
  });

  test("handles recursive Zod schemas without infinite recursion", () => {
    interface RecursiveNode {
      kind?: "leaf" | "branch" | undefined;
      child?: RecursiveNode | undefined;
    }
    const recursiveSchema: z.ZodType<RecursiveNode> = z.lazy(() =>
      z.object({
        kind: z.enum(["leaf", "branch"]).optional(),
        child: recursiveSchema.optional(),
      }),
    );

    const cyclicCommand = defineCommand({
      path: ["cyclic", "run"],
      summary: "Run a recursive schema test.",
      description: "Verify recursive schemas do not overflow the stack.",
      effect: "read",
      idempotent: true,
      options: [
        {
          flags: "--node <json>",
          name: "node",
          description: "Recursive node value.",
          type: "string",
        },
      ],
      examples: [{ command: "capacities cyclic run", description: "Run cyclic command." }],
      input: z.object({ node: recursiveSchema.optional() }),
      output: z.object({ ok: z.boolean() }),
      renderText: () => "ok",
      run: async () => ({ ok: true }),
    });

    for (const shell of COMPLETION_SHELLS) {
      const script = generateCompletionScript(shell, {
        commands: [...COMMANDS, cyclicCommand],
        groupSummaries: GROUP_SUMMARIES,
      });
      expect(script).toContain("cyclic");
    }
  });
});
