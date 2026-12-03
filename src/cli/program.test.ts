import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { DryRunInterrupt } from "../core/dry-run";
import { CliError } from "../core/errors";
import { ExitCode } from "../core/exit-codes";
import { mergeBody, readFileOrStdin } from "../core/input";
import { mapApiListPage, paginatedListSchema } from "../core/pagination";
import {
  type AnyCommandDefinition,
  defineCommand,
  validateCommandDefinition,
  validateRegistry,
} from "./command";
import { NON_AFFILIATION_NOTICE } from "./constants";
import { buildSchemaManifest } from "./manifest";
import { runCli } from "./program";
import type { Runtime, TokenStore } from "./runtime";

function createTestRuntime(
  overrides: {
    stdinText?: string;
    stdinTTY?: boolean;
    stdoutTTY?: boolean;
    stderrTTY?: boolean;
    env?: Record<string, string | undefined>;
    files?: Record<string, string>;
  } = {},
) {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const files = overrides.files ?? {};
  let storedToken: string | undefined;

  const tokenStore: TokenStore = {
    get: async () => storedToken,
    set: async (token) => {
      storedToken = token;
    },
    delete: async () => {
      const existed = storedToken !== undefined;
      storedToken = undefined;
      return existed;
    },
  };

  const runtime: Runtime = {
    env: overrides.env ?? {},
    stdout: {
      isTTY: overrides.stdoutTTY ?? false,
      write: (text) => stdoutChunks.push(text),
    },
    stderr: {
      isTTY: overrides.stderrTTY ?? false,
      write: (text) => stderrChunks.push(text),
    },
    stdin: {
      isTTY: overrides.stdinTTY ?? false,
      readAll: async () => overrides.stdinText ?? "",
      readSecret: async () => overrides.stdinText ?? "",
      readLine: async () => overrides.stdinText ?? "",
    },
    fetch: async () => new Response("{}"),
    tokenStore,
    readFile: async (path) => {
      const content = files[path];
      if (content === undefined) throw new Error(`ENOENT: ${path}`);
      return content;
    },
  };

  return {
    runtime,
    stdout: () => stdoutChunks.join(""),
    stderr: () => stderrChunks.join(""),
  };
}

const spaceGetFixture = defineCommand({
  path: ["space", "get"],
  summary: "Get the space bound to the active token.",
  description: "Use this command to check which Capacities space your token accesses.",
  effect: "read",
  idempotent: true,
  examples: [
    {
      command: "capacities space get --json",
      description: "Return the space metadata as JSON.",
    },
  ],
  environment: [
    {
      name: "CAPACITIES_API_TOKEN",
      description: "API token used for requests (takes precedence over the keychain).",
    },
  ],
  input: z.object({}),
  output: z.object({
    id: z.string(),
    title: z.string(),
  }),
  renderText(data) {
    return `${data.title} (${data.id})`;
  },
  async run() {
    return { id: "space-1", title: "My Space" };
  },
});

const itemDeleteFixture = defineCommand({
  path: ["item", "delete"],
  summary: "Delete an item.",
  description: "Use this command to permanently remove an item by ID.",
  effect: "destructive",
  idempotent: true,
  acceptsData: true,
  arguments: [
    {
      syntax: "<id>",
      name: "id",
      description: "Identifier of the item to delete.",
      required: true,
    },
  ],
  options: [
    {
      flags: "--reason <text>",
      name: "reason",
      description: "Optional audit reason.",
      type: "string",
    },
    {
      flags: "--mode <mode>",
      name: "mode",
      description: "Delete mode.",
      type: "string",
      defaultValue: "soft",
    },
  ],
  examples: [
    {
      command: "capacities item delete abc --yes",
      description: "Delete item abc without prompting.",
    },
  ],
  input: z.object({
    id: z.string().min(1),
    reason: z.string().optional(),
    mode: z.string().optional(),
  }),
  output: z.object({
    changed: z.boolean(),
    id: z.string(),
    mode: z.string().optional(),
  }),
  renderText(data) {
    return `Deleted ${data.id}`;
  },
  async run(input, context) {
    if (context.dryRun) {
      throw new DryRunInterrupt({
        method: "DELETE",
        url: `https://api.capacities.io/items/${input.id}`,
        body: input.reason !== undefined ? { reason: input.reason } : undefined,
        headers: { Authorization: "Bearer cap-api-secret123" },
      });
    }
    return { changed: true, id: input.id, ...(input.mode !== undefined && { mode: input.mode }) };
  },
});

const fixtureCommands: readonly AnyCommandDefinition[] = [spaceGetFixture, itemDeleteFixture];

const testPageSchema = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
    }),
  ),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
});

const paginatedListFixture = defineCommand({
  path: ["items", "list"],
  summary: "List items with pagination.",
  description: "Paginated fixture command for pipeline tests.",
  effect: "read",
  idempotent: true,
  acceptsData: true,
  options: [
    {
      flags: "--tag <id>",
      name: "tag",
      field: "tags",
      description: "Repeatable tag filter.",
      type: "string",
      repeatable: true,
    },
    {
      flags: "--limit <n>",
      name: "limit",
      description: "Max items.",
      type: "number",
    },
    {
      flags: "--cursor <uuid>",
      name: "cursor",
      description: "Cursor.",
      type: "string",
    },
    {
      flags: "--all",
      name: "all",
      description: "Stream all pages.",
      type: "boolean",
    },
  ],
  examples: [{ command: "capacities items list --all", description: "Stream all items." }],
  input: z.object({
    tags: z.array(z.string()).optional(),
    limit: z.number().int().min(1).max(10).optional(),
    cursor: z.string().optional(),
    all: z.boolean().optional(),
  }),
  output: paginatedListSchema(
    z.object({
      id: z.string(),
      title: z.string(),
    }),
  ),
  renderText(data) {
    return data.items.map((item) => item.title).join("\n");
  },
  async run(input, context) {
    const fetchPage = async (cursor: string | undefined) => {
      if (cursor === "fail-429") {
        throw new CliError("rate_limited", "Too many requests", {
          details: { retryAfterSeconds: 12 },
        });
      }
      if (cursor === undefined) {
        return {
          results: [{ id: "1", title: (input.tags ?? ["one"]).join(",") }],
          nextCursor:
            input.limit === 9
              ? "fail-429"
              : input.limit === 8
                ? null
                : "00000000-0000-4000-8000-000000000002",
          hasMore: input.limit !== 8,
        };
      }
      return {
        results: [{ id: "2", title: "two" }],
        nextCursor: null,
        hasMore: false,
      };
    };
    if (input.all === true) {
      return context.streamPaginated({
        initialCursor: input.cursor,
        fetchPage,
        responseSchema: testPageSchema,
      });
    }
    return mapApiListPage(await fetchPage(input.cursor), testPageSchema);
  },
});

describe("program help and discovery", () => {
  test("root help mentions capacities schema and the non-affiliation notice", async () => {
    const { runtime, stdout, stderr } = createTestRuntime();

    const code = await runCli({
      argv: ["--help"],
      version: "0.1.0",
      commands: fixtureCommands,
      runtime,
    });

    expect(code).toBe(ExitCode.Success);
    expect(stderr()).toBe("");
    expect(stdout()).toContain("capacities schema");
    expect(stdout()).toContain(NON_AFFILIATION_NOTICE);
  });

  test("command help includes summary, description, effect, examples, env vars and global options", async () => {
    const { runtime, stdout, stderr } = createTestRuntime();

    const code = await runCli({
      argv: ["space", "get", "--help"],
      version: "0.1.0",
      commands: fixtureCommands,
      runtime,
    });

    expect(code).toBe(ExitCode.Success);
    expect(stderr()).toBe("");
    expect(stdout()).toContain(spaceGetFixture.summary);
    expect(stdout()).toContain(spaceGetFixture.description);
    expect(stdout()).toContain("Effect:");
    expect(stdout()).toContain("read, idempotent");
    expect(stdout()).toContain("Examples:");
    expect(stdout()).toContain("capacities space get --json");
    expect(stdout()).toContain("CAPACITIES_API_TOKEN");
    expect(stdout()).toContain("--output <mode>");
    expect(stdout()).toContain("--fields <paths>");
  });

  test("--version prints plain semver followed by a newline", async () => {
    const { runtime, stdout, stderr } = createTestRuntime();

    const code = await runCli({
      argv: ["--version"],
      version: "1.2.3",
      commands: fixtureCommands,
      runtime,
    });

    expect(code).toBe(ExitCode.Success);
    expect(stderr()).toBe("");
    expect(stdout()).toBe("1.2.3\n");
  });
});

describe("unknown commands, options and errors", () => {
  test("unknown top-level command suggests the closest command in nextSteps", async () => {
    const { runtime, stdout, stderr } = createTestRuntime();

    const code = await runCli({
      argv: ["spaec", "get"],
      version: "0.1.0",
      commands: fixtureCommands,
      runtime,
    });

    expect(code).toBe(ExitCode.Usage);
    expect(stdout()).toBe("");
    const parsed = JSON.parse(stderr());
    expect(parsed.error.code).toBe("usage_error");
    expect(parsed.error.exitCode).toBe(ExitCode.Usage);
    expect(parsed.error.nextSteps[0].command).toBe("capacities space");
  });

  test("unknown option fails with exit code 2 and JSON error on stderr", async () => {
    const { runtime, stdout, stderr } = createTestRuntime();

    const code = await runCli({
      argv: ["space", "get", "--nope"],
      version: "0.1.0",
      commands: fixtureCommands,
      runtime,
    });

    expect(code).toBe(ExitCode.Usage);
    expect(stdout()).toBe("");
    const parsed = JSON.parse(stderr());
    expect(parsed.error.code).toBe("usage_error");
  });

  test("--token is rejected with a usage error pointing to CAPACITIES_API_TOKEN and auth login", async () => {
    const { runtime, stdout, stderr } = createTestRuntime();

    const code = await runCli({
      argv: ["space", "get", "--token", "cap-api-secret123"],
      version: "0.1.0",
      commands: fixtureCommands,
      runtime,
    });

    expect(code).toBe(ExitCode.Usage);
    expect(stdout()).toBe("");
    expect(stderr()).not.toContain("secret123");
    const parsed = JSON.parse(stderr());
    expect(parsed.error.code).toBe("usage_error");
    expect(parsed.error.hint).toContain("CAPACITIES_API_TOKEN");
    expect(parsed.error.hint).toContain("capacities auth login");
  });

  test("group without subcommand fails with usage_error listing its subcommands", async () => {
    const { runtime, stdout, stderr } = createTestRuntime();

    const code = await runCli({
      argv: ["space"],
      version: "0.1.0",
      commands: fixtureCommands,
      runtime,
    });

    expect(code).toBe(ExitCode.Usage);
    expect(stdout()).toBe("");
    const parsed = JSON.parse(stderr());
    expect(parsed.error.code).toBe("usage_error");
    expect(parsed.error.nextSteps[0].command).toBe("capacities space get");
  });
});

describe("execution pipeline", () => {
  test("warns when --fields is passed in --pretty text mode", async () => {
    const run = createTestRuntime();
    const code = await runCli({
      argv: ["space", "get", "--pretty", "--fields", "id"],
      version: "0.1.0",
      commands: fixtureCommands,
      runtime: run.runtime,
    });
    expect(code).toBe(ExitCode.Success);
    expect(run.stderr()).toContain("Warning:");
    expect(run.stderr()).toContain("--fields");
  });

  test("selects --fields and rejects unknown fields before running", async () => {
    const okRun = createTestRuntime();
    const okCode = await runCli({
      argv: ["space", "get", "--fields", "id"],
      version: "0.1.0",
      commands: fixtureCommands,
      runtime: okRun.runtime,
    });
    expect(okCode).toBe(ExitCode.Success);
    expect(JSON.parse(okRun.stdout())).toEqual({ id: "space-1" });

    const badRun = createTestRuntime();
    const badCode = await runCli({
      argv: ["space", "get", "--fields", "nope"],
      version: "0.1.0",
      commands: fixtureCommands,
      runtime: badRun.runtime,
    });
    expect(badCode).toBe(ExitCode.Usage);
    expect(badRun.stdout()).toBe("");
    const parsed = JSON.parse(badRun.stderr());
    expect(parsed.error.code).toBe("usage_error");
    expect(parsed.error.hint).toContain("id");
    expect(parsed.error.hint).toContain("title");
  });

  test("destructive command requires --yes when non-interactive, succeeds with --yes and supports --dry-run", async () => {
    const noYes = createTestRuntime();
    const noYesCode = await runCli({
      argv: ["item", "delete", "abc"],
      version: "0.1.0",
      commands: fixtureCommands,
      runtime: noYes.runtime,
    });
    expect(noYesCode).toBe(ExitCode.ConfirmationRequired);
    expect(noYes.stdout()).toBe("");
    const noYesErr = JSON.parse(noYes.stderr());
    expect(noYesErr.error.code).toBe("confirmation_required");
    expect(noYesErr.error.nextSteps[0].command).toBe("capacities item delete abc --yes");

    const withYes = createTestRuntime();
    const withYesCode = await runCli({
      argv: ["item", "delete", "abc", "--yes"],
      version: "0.1.0",
      commands: fixtureCommands,
      runtime: withYes.runtime,
    });
    expect(withYesCode).toBe(ExitCode.Success);
    expect(JSON.parse(withYes.stdout())).toEqual({ changed: true, id: "abc", mode: "soft" });

    const dryRun = createTestRuntime();
    const dryRunCode = await runCli({
      argv: ["item", "delete", "abc", "--dry-run", "--data", '{"reason":"cleanup"}'],
      version: "0.1.0",
      commands: fixtureCommands,
      runtime: dryRun.runtime,
    });
    expect(dryRunCode).toBe(ExitCode.Success);
    expect(dryRun.stdout()).not.toContain("secret123");
    expect(JSON.parse(dryRun.stdout())).toEqual({
      dryRun: true,
      request: {
        method: "DELETE",
        url: "https://api.capacities.io/items/abc",
        body: { reason: "cleanup" },
        headers: { Authorization: "Bearer cap-api-***" },
      },
    });
  });

  test("conflicting positional argument and --data fails with usage_error", async () => {
    const { runtime, stderr } = createTestRuntime();

    const code = await runCli({
      argv: ["item", "delete", "abc", "--yes", "--data", '{"id":"different"}'],
      version: "0.1.0",
      commands: fixtureCommands,
      runtime,
    });

    expect(code).toBe(ExitCode.Usage);
    const parsed = JSON.parse(stderr());
    expect(parsed.error.code).toBe("usage_error");
    expect(parsed.error.message).toContain("id");
  });

  test("defaulted convenience option does not falsely conflict with --data, while explicit flag does", async () => {
    const okRun = createTestRuntime();
    const okCode = await runCli({
      argv: ["item", "delete", "abc", "--yes", "--data", '{"mode":"hard"}'],
      version: "0.1.0",
      commands: fixtureCommands,
      runtime: okRun.runtime,
    });
    expect(okCode).toBe(ExitCode.Success);
    expect(JSON.parse(okRun.stdout())).toEqual({ changed: true, id: "abc", mode: "hard" });

    const conflictRun = createTestRuntime();
    const conflictCode = await runCli({
      argv: ["item", "delete", "abc", "--yes", "--mode", "soft", "--data", '{"mode":"hard"}'],
      version: "0.1.0",
      commands: fixtureCommands,
      runtime: conflictRun.runtime,
    });
    expect(conflictCode).toBe(ExitCode.Usage);
    expect(JSON.parse(conflictRun.stderr()).error.message).toContain("mode");
  });

  test("conflicting convenience flag and --data fails with usage_error", async () => {
    const { runtime, stderr } = createTestRuntime();

    const code = await runCli({
      argv: ["item", "delete", "abc", "--yes", "--reason", "A", "--data", '{"reason":"B"}'],
      version: "0.1.0",
      commands: fixtureCommands,
      runtime,
    });

    expect(code).toBe(ExitCode.Usage);
    const parsed = JSON.parse(stderr());
    expect(parsed.error.code).toBe("usage_error");
    expect(parsed.error.message).toContain("reason");
  });

  test("supports repeatable options, body-field mapping, strict number parsing and paginated --all streaming", async () => {
    const multiRun = createTestRuntime();
    const multiCode = await runCli({
      argv: ["items", "list", "--tag", "a", "--tag", "b", "--limit", "8", "--fields", "title"],
      version: "0.1.0",
      commands: [...fixtureCommands, paginatedListFixture],
      runtime: multiRun.runtime,
    });
    expect(multiCode).toBe(ExitCode.Success);
    expect(JSON.parse(multiRun.stdout())).toEqual({
      items: [{ title: "a,b" }],
      nextCursor: null,
    });

    const conflictRun = createTestRuntime();
    const conflictCode = await runCli({
      argv: ["items", "list", "--tag", "a", "--data", '{"tags":["b"]}'],
      version: "0.1.0",
      commands: [...fixtureCommands, paginatedListFixture],
      runtime: conflictRun.runtime,
    });
    expect(conflictCode).toBe(ExitCode.Usage);
    expect(JSON.parse(conflictRun.stderr()).error.message).toContain("tags");

    const badNumRun = createTestRuntime();
    const badNumCode = await runCli({
      argv: ["items", "list", "--limit", "abc"],
      version: "0.1.0",
      commands: [...fixtureCommands, paginatedListFixture],
      runtime: badNumRun.runtime,
    });
    expect(badNumCode).toBe(ExitCode.Usage);
    expect(JSON.parse(badNumRun.stderr()).error.code).toBe("invalid_input");

    const streamRun = createTestRuntime();
    const streamCode = await runCli({
      argv: ["items", "list", "--all", "--fields", "id"],
      version: "0.1.0",
      commands: [...fixtureCommands, paginatedListFixture],
      runtime: streamRun.runtime,
    });
    expect(streamCode).toBe(ExitCode.Success);
    expect(streamRun.stderr()).toBe("");
    expect(
      streamRun
        .stdout()
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    ).toEqual([{ id: "1" }, { id: "2" }]);

    const rateLimitRun = createTestRuntime();
    const rateLimitCode = await runCli({
      argv: ["items", "list", "--all", "--limit", "9"],
      version: "0.1.0",
      commands: [...fixtureCommands, paginatedListFixture],
      runtime: rateLimitRun.runtime,
    });
    expect(rateLimitCode).toBe(ExitCode.RateLimited);
    expect(JSON.parse(rateLimitRun.stdout().trim())).toEqual({ id: "1", title: "one" });
    const rateLimitErr = JSON.parse(rateLimitRun.stderr()).error;
    expect(rateLimitErr.code).toBe("rate_limited");
    expect(rateLimitErr.details.nextCursor).toBe("fail-429");
    expect(rateLimitErr.details.retryAfterSeconds).toBe(12);
  });

  test("repeatable options collect multiple values, omit when absent, and conflict with --data", async () => {
    const seenPrompts: string[] = [];
    const repeatableFixture = defineCommand({
      path: ["item", "tag"],
      summary: "Tag an item.",
      description: "Attach one or more tags.",
      effect: "destructive",
      idempotent: true,
      acceptsData: true,
      options: [
        {
          flags: "--tag <value>",
          name: "tag",
          description: "Tag value (repeatable).",
          type: "string",
          repeatable: true,
        },
      ],
      confirmPrompt: (input) => `Apply ${input.tag?.length ?? 0} tags?`,
      examples: [
        { command: "capacities item tag --tag a --tag b --yes", description: "Add tags." },
      ],
      input: z.object({ tag: z.array(z.string()).optional() }),
      output: z.object({ changed: z.boolean(), tags: z.array(z.string()) }),
      renderText: (data) => data.tags.join(", "),
      run: async (input) => ({ changed: true, tags: input.tag ?? [] }),
    });

    const multiRun = createTestRuntime();
    const multiCode = await runCli({
      argv: ["item", "tag", "--tag", "one", "--tag", "two", "--yes"],
      version: "0.1.0",
      commands: [repeatableFixture],
      runtime: multiRun.runtime,
    });
    expect(multiCode).toBe(ExitCode.Success);
    expect(JSON.parse(multiRun.stdout())).toEqual({ changed: true, tags: ["one", "two"] });

    const dataOnlyRun = createTestRuntime();
    const dataOnlyCode = await runCli({
      argv: ["item", "tag", "--data", '{"tag":["from-data"]}', "--yes"],
      version: "0.1.0",
      commands: [repeatableFixture],
      runtime: dataOnlyRun.runtime,
    });
    expect(dataOnlyCode).toBe(ExitCode.Success);
    expect(JSON.parse(dataOnlyRun.stdout())).toEqual({ changed: true, tags: ["from-data"] });

    const conflictRun = createTestRuntime();
    const conflictCode = await runCli({
      argv: ["item", "tag", "--tag", "cli", "--data", '{"tag":["body"]}', "--yes"],
      version: "0.1.0",
      commands: [repeatableFixture],
      runtime: conflictRun.runtime,
    });
    expect(conflictCode).toBe(ExitCode.Usage);
    expect(JSON.parse(conflictRun.stderr()).error.message).toContain("tag");

    const ttyRun = createTestRuntime({ stdinTTY: true, stderrTTY: true, stdinText: "y" });
    ttyRun.runtime.stdin.readLine = async (prompt) => {
      seenPrompts.push(prompt);
      return "y";
    };
    const ttyCode = await runCli({
      argv: ["item", "tag", "--tag", "one", "--tag", "two"],
      version: "0.1.0",
      commands: [repeatableFixture],
      runtime: ttyRun.runtime,
    });
    expect(ttyCode).toBe(ExitCode.Success);
    expect(seenPrompts).toEqual(["Apply 2 tags? [y/N] "]);
  });

  test("defaultResultMode writes text by default, honors explicit json/ndjson/--fields, and keeps stderr JSON by default", async () => {
    const rawTextFixture = defineCommand({
      path: ["script", "emit"],
      summary: "Emit raw script text by default.",
      description: "Test command defaulting stdout to text while keeping JSON errors.",
      defaultResultMode: "text",
      effect: "read",
      idempotent: true,
      arguments: [{ syntax: "<target>", name: "target", description: "Target.", required: true }],
      examples: [{ command: "capacities script emit bash", description: "Emit script." }],
      input: z.object({ target: z.enum(["bash", "zsh"]) }),
      output: z.object({ target: z.enum(["bash", "zsh"]), script: z.string() }),
      renderText: (data) => data.script,
      run: async (input) => ({ target: input.target, script: `# ${input.target}` }),
    });

    const defaultRun = createTestRuntime();
    expect(
      await runCli({
        argv: ["script", "emit", "bash"],
        version: "0.1.0",
        commands: [rawTextFixture],
        runtime: defaultRun.runtime,
      }),
    ).toBe(ExitCode.Success);
    expect(defaultRun.stdout()).toBe("# bash\n");
    expect(defaultRun.stderr()).toBe("");

    for (const flag of [["--json"], ["--output", "json"], ["--output", "ndjson"]] as const) {
      const jsonRun = createTestRuntime();
      expect(
        await runCli({
          argv: ["script", "emit", "zsh", ...flag],
          version: "0.1.0",
          commands: [rawTextFixture],
          runtime: jsonRun.runtime,
        }),
      ).toBe(ExitCode.Success);
      expect(jsonRun.stderr()).toBe("");
      expect(JSON.parse(jsonRun.stdout())).toEqual({ target: "zsh", script: "# zsh" });
    }

    const projectedRun = createTestRuntime();
    expect(
      await runCli({
        argv: ["script", "emit", "bash", "--json", "--fields", "target"],
        version: "0.1.0",
        commands: [rawTextFixture],
        runtime: projectedRun.runtime,
      }),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(projectedRun.stdout())).toEqual({ target: "bash" });

    const validFieldsRawRun = createTestRuntime();
    expect(
      await runCli({
        argv: ["script", "emit", "bash", "--fields", "target"],
        version: "0.1.0",
        commands: [rawTextFixture],
        runtime: validFieldsRawRun.runtime,
      }),
    ).toBe(ExitCode.Success);
    expect(validFieldsRawRun.stdout()).toBe("# bash\n");
    expect(JSON.parse(validFieldsRawRun.stderr()).warning.code).toBe("fields_ignored_in_text_mode");

    const invalidFieldsRawRun = createTestRuntime();
    expect(
      await runCli({
        argv: ["script", "emit", "bash", "--fields", "nope"],
        version: "0.1.0",
        commands: [rawTextFixture],
        runtime: invalidFieldsRawRun.runtime,
      }),
    ).toBe(ExitCode.Usage);
    expect(invalidFieldsRawRun.stdout()).toBe("");
    expect(JSON.parse(invalidFieldsRawRun.stderr()).error.code).toBe("usage_error");

    const badInputJsonErrRun = createTestRuntime();
    expect(
      await runCli({
        argv: ["script", "emit", "fish"],
        version: "0.1.0",
        commands: [rawTextFixture],
        runtime: badInputJsonErrRun.runtime,
      }),
    ).toBe(ExitCode.Usage);
    expect(badInputJsonErrRun.stdout()).toBe("");
    expect(JSON.parse(badInputJsonErrRun.stderr()).error.code).toBe("invalid_input");

    const badInputPrettyErrRun = createTestRuntime();
    expect(
      await runCli({
        argv: ["script", "emit", "fish", "--pretty"],
        version: "0.1.0",
        commands: [rawTextFixture],
        runtime: badInputPrettyErrRun.runtime,
      }),
    ).toBe(ExitCode.Usage);
    expect(badInputPrettyErrRun.stdout()).toBe("");
    expect(badInputPrettyErrRun.stderr()).toContain("Error (invalid_input):");
  });

  test("async normalizeInput receives runtime and dataSource and avoids double stdin reads", async () => {
    const asyncNormalizeFixture = defineCommand({
      path: ["note", "import"],
      summary: "Import a note.",
      description: "Import text from a file or stdin.",
      effect: "write",
      idempotent: false,
      acceptsData: true,
      options: [
        {
          flags: "--file <path>",
          name: "file",
          description: "Read note text from a file or '-'.",
          type: "string",
        },
      ],
      normalizeInput: async (raw) => {
        if (
          typeof raw.flags.file === "string" &&
          raw.dataSource === "-" &&
          raw.flags.file === "-"
        ) {
          throw new CliError("usage_error", "Cannot read both --data and --file from stdin.");
        }
        const base = raw.readData !== undefined ? mergeBody(await raw.readData(), {}) : {};
        if (typeof raw.flags.file === "string") {
          base.text = await readFileOrStdin(
            raw.flags.file,
            raw.runtime.stdin,
            raw.runtime.readFile,
            "--file",
          );
        }
        return base;
      },
      examples: [{ command: "capacities note import --file note.md", description: "Import file." }],
      input: z.object({ title: z.string(), text: z.string() }),
      output: z.object({ title: z.string(), text: z.string() }),
      renderText: (data) => `${data.title}: ${data.text}`,
      run: async (input) => input,
    });

    const fileRun = createTestRuntime({ files: { "note.md": "Body from file" } });
    const fileCode = await runCli({
      argv: ["note", "import", "--data", '{"title":"Hello"}', "--file", "note.md"],
      version: "0.1.0",
      commands: [asyncNormalizeFixture],
      runtime: fileRun.runtime,
    });
    expect(fileCode).toBe(ExitCode.Success);
    expect(JSON.parse(fileRun.stdout())).toEqual({ title: "Hello", text: "Body from file" });

    let stdinReadCount = 0;
    const stdinRun = createTestRuntime({ stdinText: "Body from stdin" });
    stdinRun.runtime.stdin.readAll = async () => {
      stdinReadCount += 1;
      return "Body from stdin";
    };
    const stdinCode = await runCli({
      argv: ["note", "import", "--data", '{"title":"Piped"}', "--file", "-"],
      version: "0.1.0",
      commands: [asyncNormalizeFixture],
      runtime: stdinRun.runtime,
    });
    expect(stdinCode).toBe(ExitCode.Success);
    expect(stdinReadCount).toBe(1);
    expect(JSON.parse(stdinRun.stdout())).toEqual({ title: "Piped", text: "Body from stdin" });

    let doubleReadCount = 0;
    const doubleStdinRun = createTestRuntime({ stdinText: "# Raw markdown" });
    doubleStdinRun.runtime.stdin.readAll = async () => {
      doubleReadCount += 1;
      return "# Raw markdown";
    };
    const doubleStdinCode = await runCli({
      argv: ["note", "import", "--data", "-", "--file", "-"],
      version: "0.1.0",
      commands: [asyncNormalizeFixture],
      runtime: doubleStdinRun.runtime,
    });
    expect(doubleStdinCode).toBe(ExitCode.Usage);
    expect(doubleReadCount).toBe(0);
    expect(JSON.parse(doubleStdinRun.stderr()).error.code).toBe("usage_error");
  });
});

describe("registry validation", () => {
  test("passes for complete command definitions", () => {
    expect(validateRegistry(fixtureCommands)).toEqual([]);
  });

  test("fails for a fixture command missing an example", () => {
    const missingExample = defineCommand({
      ...spaceGetFixture,
      path: ["fixture", "no-example"],
      examples: [],
    });

    const errors = validateCommandDefinition(missingExample);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toContain("example");
  });

  test("fails when summary or description is missing", () => {
    const incomplete = defineCommand({
      ...spaceGetFixture,
      path: ["fixture", "incomplete"],
      summary: "",
      description: "   ",
    });

    const errors = validateCommandDefinition(incomplete);
    expect(errors.some((e) => e.includes("summary"))).toBeTrue();
    expect(errors.some((e) => e.includes("description"))).toBeTrue();
  });
});

describe("schema manifest builder", () => {
  test("sorts commands by name, includes exit codes and error codes, and produces identical bytes across builds", () => {
    const first = buildSchemaManifest({
      version: "0.1.0",
      commands: [spaceGetFixture, itemDeleteFixture],
    });
    const second = buildSchemaManifest({
      version: "0.1.0",
      commands: [itemDeleteFixture, spaceGetFixture],
    });

    expect(first.commands.map((cmd) => cmd.name)).toEqual(["item delete", "space get"]);
    expect(first.exitCodes.length).toBe(10);
    expect(first.errorCodes.length).toBeGreaterThan(10);
    expect(first.commands[1]?.inputSchema).toBeDefined();
    expect(first.commands[1]?.outputSchema).toBeDefined();
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });
});
