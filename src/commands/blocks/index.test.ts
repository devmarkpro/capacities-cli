import { afterEach, describe, expect, test } from "bun:test";
import {
  type FakeCapacitiesServer,
  startFakeCapacitiesServer,
} from "../../../test/e2e/fake-server";
import {
  APPENDED_BLOCKS_OBJECT_FIXTURE,
  DELETED_BLOCK_OBJECT_FIXTURE,
  OBJECT_FIXTURE,
  UPDATED_BLOCK_OBJECT_FIXTURE,
} from "../../../test/fixtures/api";
import { MemoryTokenStore } from "../../auth/token-store";
import { runCli } from "../../cli/run";
import type { Runtime } from "../../cli/runtime";
import { ExitCode } from "../../core/exit-codes";

const OBJECT_ID = OBJECT_FIXTURE.id;
const BLOCK_ID = "0742d198-776c-4329-8524-9f320908d425";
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
    ttyConfirm?: boolean;
  } = {},
) {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const files = options.files ?? {};
  const isTTY = options.ttyConfirm === true;
  const runtime: Runtime = {
    env: options.env ?? {},
    stdout: { isTTY: false, write: (text) => stdoutChunks.push(text) },
    stderr: { isTTY, write: (text) => stderrChunks.push(text) },
    stdin: {
      isTTY,
      readAll: async () => options.stdinText ?? "",
      readSecret: async () => options.stdinText ?? "",
      readLine: async (prompt, out) => {
        if (prompt !== undefined && out !== undefined) {
          out.write(prompt);
        }
        return options.stdinText ?? "";
      },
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

describe("blocks commands (in-process)", () => {
  test("blocks append covers markdown, file, data, positions, conflicts, validation, --pretty, and --dry-run", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const mdCtx = createInProcessRuntime({ env });
    expect(
      await runCli(
        ["blocks", "append", OBJECT_ID, "--markdown", "@literal", "--position", "end"],
        mdCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(mdCtx.stdout())).toEqual({
      ...APPENDED_BLOCKS_OBJECT_FIXTURE,
      changed: true,
    });

    const fileCtx = createInProcessRuntime({
      env,
      files: { "note.md": "# From file\n" },
    });
    expect(
      await runCli(
        [
          "blocks",
          "append",
          OBJECT_ID,
          "--property-id",
          "notes",
          "--parent-block-id",
          BLOCK_ID,
          "--position",
          "start",
          "--file",
          "note.md",
          "--pretty",
        ],
        fileCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(fileCtx.stdout()).toContain("Appended blocks to object");

    const afterCtx = createInProcessRuntime({ env });
    expect(
      await runCli(
        [
          "blocks",
          "append",
          OBJECT_ID,
          "--after-block",
          BLOCK_ID,
          "--data",
          '{"blocks":[{"type":"HorizontalLineBlock"}]}',
        ],
        afterCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(server.requests).toHaveLength(3);

    for (const args of [
      ["blocks", "append", OBJECT_ID, "--markdown", "A", "--file", "note.md"],
      ["blocks", "append", OBJECT_ID, "--data", "-", "--file", "-"],
      ["blocks", "append", OBJECT_ID, "--position", "invalid", "--markdown", "A"],
      [
        "blocks",
        "append",
        OBJECT_ID,
        "--position",
        "start",
        "--after-block",
        BLOCK_ID,
        "--markdown",
        "A",
      ],
      ["blocks", "append", OBJECT_ID, "--position", "after_block", "--markdown", "A"],
      ["blocks", "append", OBJECT_ID, "--file", "note.md", "--data", '{"markdown":"B"}'],
      ["blocks", "append", OBJECT_ID],
      [
        "blocks",
        "append",
        OBJECT_ID,
        "--markdown",
        "A",
        "--data",
        '{"blocks":[{"type":"HorizontalLineBlock"}]}',
      ],
      [
        "blocks",
        "append",
        OBJECT_ID,
        "--file",
        "-",
        "--data",
        '{"blocks":[{"type":"HorizontalLineBlock"}]}',
      ],
    ]) {
      const ctx = createInProcessRuntime({
        env,
        files: { "note.md": "x" },
        stdinText: "{}",
      });
      expect(await runCli(args, ctx.runtime)).toBe(ExitCode.Usage);
    }
    expect(server.requests).toHaveLength(3);

    const dryRunCtx = createInProcessRuntime();
    expect(
      await runCli(
        ["blocks", "append", OBJECT_ID, "--markdown", "Preview", "--dry-run"],
        dryRunCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(dryRunCtx.stdout())).toMatchObject({
      dryRun: true,
      request: { method: "POST" },
    });
  });

  test("blocks daily-note-append covers empty 200 OK, --date, --no-timestamp, --file, --data, --pretty, and conflicts", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const defaultCtx = createInProcessRuntime({ env });
    expect(
      await runCli(["blocks", "daily-note-append", "--markdown", "Hello"], defaultCtx.runtime),
    ).toBe(ExitCode.Success);
    expect(defaultCtx.stderr()).toBe("");
    expect(JSON.parse(defaultCtx.stdout())).toEqual({
      changed: true,
      queued: true,
      date: null,
      noTimeStamp: false,
    });

    const datedCtx = createInProcessRuntime({
      env,
      files: { "daily.md": "# Today" },
    });
    expect(
      await runCli(
        [
          "blocks",
          "daily-note-append",
          "--date",
          "2026-04-01T00:00:00.000Z",
          "--no-timestamp",
          "--file",
          "daily.md",
          "--pretty",
        ],
        datedCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(datedCtx.stdout()).toContain("Queued daily note append");
    expect(datedCtx.stdout()).toContain("2026-04-01T00:00:00.000Z");
    expect(datedCtx.stdout()).toContain("omitted");

    const dataCtx = createInProcessRuntime({ env });
    expect(
      await runCli(
        [
          "blocks",
          "daily-note-append",
          "--data",
          '{"blocks":[{"type":"HorizontalLineBlock"}]}',
          "--pretty",
        ],
        dataCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(dataCtx.stdout()).toContain("today (default)");
    expect(dataCtx.stdout()).toContain("included");
    expect(server.requests).toHaveLength(3);

    for (const args of [
      [
        "blocks",
        "daily-note-append",
        "--no-timestamp",
        "--data",
        '{"noTimeStamp":false,"markdown":"Hi"}',
      ],
      ["blocks", "daily-note-append", "--markdown", "A", "--file", "daily.md"],
      ["blocks", "daily-note-append", "--data", "-", "--file", "-"],
      ["blocks", "daily-note-append"],
    ]) {
      const ctx = createInProcessRuntime({ env, files: { "daily.md": "Hi" }, stdinText: "{}" });
      expect(await runCli(args, ctx.runtime)).toBe(ExitCode.Usage);
    }
    expect(server.requests).toHaveLength(3);
  });

  test("blocks update covers --text, --property-id, --data, conflicts, --pretty, and --dry-run", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const textCtx = createInProcessRuntime({ env });
    expect(
      await runCli(
        [
          "blocks",
          "update",
          OBJECT_ID,
          BLOCK_ID,
          "--property-id",
          "notes",
          "--text",
          "Updated",
          "--pretty",
        ],
        textCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(textCtx.stdout()).toContain("Updated block in object");

    const dataCtx = createInProcessRuntime({ env });
    expect(
      await runCli(
        [
          "blocks",
          "update",
          "--data",
          JSON.stringify({
            id: OBJECT_ID,
            blockId: BLOCK_ID,
            block: { type: "HorizontalLineBlock" },
          }),
        ],
        dataCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(dataCtx.stdout())).toEqual({
      ...UPDATED_BLOCK_OBJECT_FIXTURE,
      changed: true,
    });
    expect(server.requests).toHaveLength(2);

    const conflictCtx = createInProcessRuntime({ env });
    expect(
      await runCli(
        [
          "blocks",
          "update",
          OBJECT_ID,
          BLOCK_ID,
          "--text",
          "A",
          "--data",
          '{"block":{"type":"HorizontalLineBlock"}}',
        ],
        conflictCtx.runtime,
      ),
    ).toBe(ExitCode.Usage);
    expect(server.requests).toHaveLength(2);

    const dryRunCtx = createInProcessRuntime();
    expect(
      await runCli(
        ["blocks", "update", OBJECT_ID, BLOCK_ID, "--text", "Preview", "--dry-run"],
        dryRunCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(dryRunCtx.stdout())).toMatchObject({
      dryRun: true,
      request: { method: "PATCH" },
    });
  });

  test("blocks delete covers confirmation prompt, --yes, --pretty, and --dry-run", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const blockedCtx = createInProcessRuntime({ env });
    expect(await runCli(["blocks", "delete", OBJECT_ID, BLOCK_ID], blockedCtx.runtime)).toBe(
      ExitCode.ConfirmationRequired,
    );

    const interactiveCtx = createInProcessRuntime({ env, ttyConfirm: true, stdinText: "y" });
    expect(await runCli(["blocks", "delete", OBJECT_ID, BLOCK_ID], interactiveCtx.runtime)).toBe(
      ExitCode.Success,
    );
    expect(interactiveCtx.stderr()).toContain(`Delete block ${BLOCK_ID}`);
    expect(JSON.parse(interactiveCtx.stdout())).toEqual({
      ...DELETED_BLOCK_OBJECT_FIXTURE,
      changed: true,
    });

    const prettyCtx = createInProcessRuntime({ env });
    expect(
      await runCli(
        ["blocks", "delete", OBJECT_ID, BLOCK_ID, "--yes", "--pretty"],
        prettyCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(prettyCtx.stdout()).toContain("Deleted block from object");
    expect(server.requests).toHaveLength(2);

    const dryRunCtx = createInProcessRuntime();
    expect(
      await runCli(["blocks", "delete", OBJECT_ID, BLOCK_ID, "--dry-run"], dryRunCtx.runtime),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(dryRunCtx.stdout())).toMatchObject({
      dryRun: true,
      request: { method: "DELETE" },
    });
  });
});
