import { afterEach, describe, expect, test } from "bun:test";
import {
  type FakeCapacitiesServer,
  startFakeCapacitiesServer,
} from "../../../test/e2e/fake-server";
import {
  CREATED_OBJECT_MARKDOWN_FIXTURE,
  OBJECT_MARKDOWN_FIXTURE,
  UPDATED_OBJECT_MARKDOWN_FIXTURE,
} from "../../../test/fixtures/api";
import { MemoryTokenStore } from "../../auth/token-store";
import { runCli } from "../../cli/run";
import type { Runtime } from "../../cli/runtime";
import { ExitCode } from "../../core/exit-codes";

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

function createInProcessRuntime(
  options: {
    env?: Record<string, string | undefined>;
    stdinText?: string;
    files?: Record<string, string>;
  } = {},
) {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const files = options.files ?? {};
  const runtime: Runtime = {
    env: options.env ?? {},
    stdout: { isTTY: false, write: (text) => stdoutChunks.push(text) },
    stderr: { isTTY: false, write: (text) => stderrChunks.push(text) },
    stdin: {
      isTTY: false,
      readAll: async () => options.stdinText ?? "",
      readSecret: async () => options.stdinText ?? "",
      readLine: async () => options.stdinText ?? "",
    },
    fetch,
    tokenStore: new MemoryTokenStore(),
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

describe("object markdown commands (in-process)", () => {
  test("object markdown get renders JSON, --fields, raw sanitized --pretty, and fallback on mismatch", async () => {
    const server = startServer({
      objectMarkdown: {
        ...OBJECT_MARKDOWN_FIXTURE,
        markdown: "# Clean\n\u001b[31mBody\u001b[0m",
      },
    });
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const jsonCtx = createInProcessRuntime({ env });
    expect(
      await runCli(["object", "markdown", "get", OBJECT_MARKDOWN_FIXTURE.id], jsonCtx.runtime),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(jsonCtx.stdout())).toMatchObject({
      id: OBJECT_MARKDOWN_FIXTURE.id,
      structureId: OBJECT_MARKDOWN_FIXTURE.structureId,
    });

    const fieldsCtx = createInProcessRuntime({ env });
    expect(
      await runCli(
        ["object", "markdown", "get", OBJECT_MARKDOWN_FIXTURE.id, "--fields", "id,markdown"],
        fieldsCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(fieldsCtx.stdout())).toEqual({
      id: OBJECT_MARKDOWN_FIXTURE.id,
      markdown: "# Clean\n\u001b[31mBody\u001b[0m",
    });

    const prettyCtx = createInProcessRuntime({ env });
    expect(
      await runCli(
        ["object", "markdown", "get", OBJECT_MARKDOWN_FIXTURE.id, "--pretty"],
        prettyCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(prettyCtx.stdout()).toBe("# Clean\nBody\n");
    expect(prettyCtx.stdout()).not.toContain("Structure:");

    const invalidCtx = createInProcessRuntime({ env });
    expect(await runCli(["object", "markdown", "get", "../escape"], invalidCtx.runtime)).toBe(
      ExitCode.Usage,
    );
    expect(server.requests).toHaveLength(3);

    const mismatchServer = startServer({ objectMarkdown: { bad: "payload" } });
    const mismatchCtx = createInProcessRuntime({
      env: {
        CAPACITIES_API_URL: mismatchServer.url,
        CAPACITIES_API_TOKEN: mismatchServer.validToken,
      },
    });
    expect(
      await runCli(
        ["object", "markdown", "get", OBJECT_MARKDOWN_FIXTURE.id, "--pretty"],
        mismatchCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(mismatchCtx.stdout())).toEqual({ bad: "payload" });
    expect(mismatchCtx.stderr()).toContain("did not match the expected SDK schema");
  });

  test("object markdown create handles --markdown, --file, --data, conflicts, --dry-run, and schema mismatch", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const inlineCtx = createInProcessRuntime({ env });
    expect(
      await runCli(
        [
          "object",
          "markdown",
          "create",
          "--structure-id",
          "RootPage",
          "--markdown",
          "@literal heading",
        ],
        inlineCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(inlineCtx.stdout())).toEqual({
      ...CREATED_OBJECT_MARKDOWN_FIXTURE,
      changed: true,
    });

    const prettyFileCtx = createInProcessRuntime({
      env,
      files: { "note.md": "# From file\n" },
    });
    expect(
      await runCli(
        [
          "object",
          "markdown",
          "create",
          "--structure-id",
          "RootPage",
          "--file",
          "note.md",
          "--pretty",
        ],
        prettyFileCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(prettyFileCtx.stdout()).toContain("Created object");
    expect(prettyFileCtx.stdout()).toContain(CREATED_OBJECT_MARKDOWN_FIXTURE.id);

    const stdinFileCtx = createInProcessRuntime({ env, stdinText: "# Piped Markdown\n" });
    expect(
      await runCli(
        ["object", "markdown", "create", "--data", '{"structureId":"RootPage"}', "--file", "-"],
        stdinFileCtx.runtime,
      ),
    ).toBe(ExitCode.Success);

    const atFileCtx = createInProcessRuntime({
      env,
      files: { "body.json": '{"structureId":"RootPage","markdown":"# Via file"}' },
    });
    expect(
      await runCli(["object", "markdown", "create", "--data", "@body.json"], atFileCtx.runtime),
    ).toBe(ExitCode.Success);

    const stdinDataCtx = createInProcessRuntime({
      env,
      stdinText: '{"structureId":"RootPage","markdown":"# Via stdin"}',
    });
    expect(
      await runCli(["object", "markdown", "create", "--data", "-"], stdinDataCtx.runtime),
    ).toBe(ExitCode.Success);
    expect(server.requests).toHaveLength(5);

    for (const args of [
      [
        "object",
        "markdown",
        "create",
        "--structure-id",
        "RootPage",
        "--markdown",
        "a",
        "--file",
        "note.md",
      ],
      ["object", "markdown", "create", "--structure-id", "RootPage", "--data", "-", "--file", "-"],
      [
        "object",
        "markdown",
        "create",
        "--data",
        '{"structureId":"RootPage","markdown":"existing"}',
        "--file",
        "note.md",
      ],
      [
        "object",
        "markdown",
        "create",
        "--structure-id",
        "RootPage",
        "--markdown",
        "inline",
        "--data",
        '{"structureId":"RootPage","markdown":"body"}',
      ],
      ["object", "markdown", "create", "--structure-id", "RootPage", "--file", "missing.md"],
    ]) {
      const ctx = createInProcessRuntime({
        env,
        files: { "note.md": "# From file\n" },
        stdinText: "raw markdown",
      });
      expect(await runCli(args, ctx.runtime)).toBe(ExitCode.Usage);
    }
    expect(server.requests).toHaveLength(5);

    const dryRunCtx = createInProcessRuntime();
    expect(
      await runCli(
        [
          "object",
          "markdown",
          "create",
          "--structure-id",
          "RootPage",
          "--markdown",
          "# Preview",
          "--dry-run",
        ],
        dryRunCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(dryRunCtx.stdout())).toMatchObject({
      dryRun: true,
      request: { method: "POST" },
    });

    const mismatchObjectServer = startServer({ createdObjectMarkdown: { unexpected: "shape" } });
    const mismatchObjCtx = createInProcessRuntime({
      env: {
        CAPACITIES_API_URL: mismatchObjectServer.url,
        CAPACITIES_API_TOKEN: mismatchObjectServer.validToken,
      },
    });
    expect(
      await runCli(
        ["object", "markdown", "create", "--structure-id", "RootPage", "--markdown", "# Hi"],
        mismatchObjCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(mismatchObjCtx.stdout())).toEqual({
      changed: true,
      unexpected: "shape",
    });

    const mismatchArrayServer = startServer({ createdObjectMarkdown: ["unexpected"] });
    const mismatchArrCtx = createInProcessRuntime({
      env: {
        CAPACITIES_API_URL: mismatchArrayServer.url,
        CAPACITIES_API_TOKEN: mismatchArrayServer.validToken,
      },
    });
    expect(
      await runCli(
        ["object", "markdown", "create", "--structure-id", "RootPage", "--markdown", "# Hi"],
        mismatchArrCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(mismatchArrCtx.stdout())).toEqual({
      changed: true,
      data: ["unexpected"],
    });
  });

  test("object markdown update handles --markdown, --file, --data, validation, --dry-run, and schema mismatch", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const updateInlineCtx = createInProcessRuntime({ env });
    expect(
      await runCli(
        [
          "object",
          "markdown",
          "update",
          OBJECT_MARKDOWN_FIXTURE.id,
          "--markdown",
          "---\ndescription: Updated\n---\n",
        ],
        updateInlineCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(updateInlineCtx.stdout())).toEqual({
      ...UPDATED_OBJECT_MARKDOWN_FIXTURE,
      changed: true,
    });

    const updatePrettyCtx = createInProcessRuntime({
      env,
      files: { "frontmatter.md": "---\ndescription: File update\n---\n" },
    });
    expect(
      await runCli(
        [
          "object",
          "markdown",
          "update",
          OBJECT_MARKDOWN_FIXTURE.id,
          "--file",
          "frontmatter.md",
          "--pretty",
        ],
        updatePrettyCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(updatePrettyCtx.stdout()).toContain("Updated object");
    expect(updatePrettyCtx.stdout()).toContain(UPDATED_OBJECT_MARKDOWN_FIXTURE.id);

    const updateStdinCtx = createInProcessRuntime({
      env,
      stdinText: "---\ntitle: From stdin\n---\n",
    });
    expect(
      await runCli(
        ["object", "markdown", "update", OBJECT_MARKDOWN_FIXTURE.id, "--file", "-"],
        updateStdinCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(server.requests).toHaveLength(3);

    for (const args of [
      ["object", "markdown", "update", "not-a-uuid", "--markdown", "---\na: b\n---"],
      ["object", "markdown", "update", OBJECT_MARKDOWN_FIXTURE.id],
      [
        "object",
        "markdown",
        "update",
        OBJECT_MARKDOWN_FIXTURE.id,
        "--markdown",
        "a",
        "--file",
        "frontmatter.md",
      ],
      ["object", "markdown", "update", OBJECT_MARKDOWN_FIXTURE.id, "--data", "-", "--file", "-"],
      [
        "object",
        "markdown",
        "update",
        OBJECT_MARKDOWN_FIXTURE.id,
        "--data",
        `{"id":"${OBJECT_MARKDOWN_FIXTURE.id}","markdown":"---\\na: b\\n---"}`,
      ],
    ]) {
      const ctx = createInProcessRuntime({
        env,
        files: { "frontmatter.md": "---\na: b\n---\n" },
        stdinText: "---\na: b\n---\n",
      });
      expect(await runCli(args, ctx.runtime)).toBe(ExitCode.Usage);
    }
    expect(server.requests).toHaveLength(3);

    const dryRunCtx = createInProcessRuntime();
    expect(
      await runCli(
        [
          "object",
          "markdown",
          "update",
          OBJECT_MARKDOWN_FIXTURE.id,
          "--markdown",
          "---\ndescription: Preview\n---",
          "--dry-run",
        ],
        dryRunCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(dryRunCtx.stdout())).toMatchObject({
      dryRun: true,
      request: { method: "PATCH" },
    });

    const mismatchServer = startServer({ updatedObjectMarkdown: { unexpected: "shape" } });
    const mismatchCtx = createInProcessRuntime({
      env: {
        CAPACITIES_API_URL: mismatchServer.url,
        CAPACITIES_API_TOKEN: mismatchServer.validToken,
      },
    });
    expect(
      await runCli(
        [
          "object",
          "markdown",
          "update",
          OBJECT_MARKDOWN_FIXTURE.id,
          "--markdown",
          "---\ndescription: Mismatch\n---",
        ],
        mismatchCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(mismatchCtx.stdout())).toEqual({
      changed: true,
      unexpected: "shape",
    });
  });
});
