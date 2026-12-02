import { afterEach, describe, expect, test } from "bun:test";
import {
  type FakeCapacitiesServer,
  startFakeCapacitiesServer,
} from "../../../test/e2e/fake-server";
import {
  CREATED_OBJECT_FIXTURE,
  OBJECT_FIXTURE,
  UPDATED_OBJECT_FIXTURE,
  URL_OBJECT_FIXTURE,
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
    stdinTTY?: boolean;
    stderrTTY?: boolean;
    files?: Record<string, string>;
  } = {},
) {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const files = options.files ?? {};
  const runtime: Runtime = {
    env: options.env ?? {},
    stdout: { isTTY: false, write: (text) => stdoutChunks.push(text) },
    stderr: { isTTY: options.stderrTTY ?? false, write: (text) => stderrChunks.push(text) },
    stdin: {
      isTTY: options.stdinTTY ?? false,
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

describe("object commands (in-process)", () => {
  test("object get renders JSON, all property types in --pretty mode, and schema-mismatch fallback", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const jsonCtx = createInProcessRuntime({ env });
    expect(await runCli(["object", "get", OBJECT_FIXTURE.id], jsonCtx.runtime)).toBe(
      ExitCode.Success,
    );
    expect(JSON.parse(jsonCtx.stdout())).toEqual(OBJECT_FIXTURE);

    const richObject = {
      id: OBJECT_FIXTURE.id,
      structureId: OBJECT_FIXTURE.structureId,
      collections: OBJECT_FIXTURE.collections,
      properties: {
        title: { type: "title", title: { value: null } },
        summary: { type: "text", text: { value: null } },
        count: { type: "number", number: { value: null } },
        done: { type: "boolean", boolean: { value: true } },
        doneNull: { type: "boolean", boolean: { value: null } },
        link: { type: "url", url: { value: "https://example.com" } },
        linkNull: { type: "url", url: { value: null } },
        when: {
          type: "date",
          date: { start: "2026-01-01", end: "2026-01-02", dateResolution: "day" },
        },
        whenStart: {
          type: "date",
          date: { start: "2026-01-01", end: null, dateResolution: "day" },
        },
        whenEmpty: { type: "date", date: { start: null, end: null, dateResolution: "day" } },
        labelsEmpty: { type: "label", label: [] },
        related: {
          type: "entity",
          entity: [
            {
              id: "1c7d4160-b2cc-4f88-90b5-58281c74d92b",
              title: "Target",
              structureId: "RootPage",
            },
          ],
        },
        relatedEmpty: { type: "entity", entity: [] },
        aliases: { type: "aliases", aliases: { value: ["Alpha", "Beta"] } },
        aliasesEmpty: { type: "aliases", aliases: { value: [] } },
        icon: { type: "icon", icon: { value: { type: "emoji", val: "📚" } } },
        iconEmpty: { type: "icon", icon: { value: null } },
        createdAt: { type: "createdAt", createdAt: { value: "2026-01-01T00:00:00.000Z" } },
        lastUpdatedAt: {
          type: "lastUpdatedAt",
          lastUpdatedAt: { value: "2026-01-02T00:00:00.000Z" },
        },
        rich: {
          type: "richText",
          richText: { value: [{ type: "TextToken", text: "Rich note", style: {} }] },
        },
        richEmpty: { type: "richText", richText: { value: [] } },
      },
      files: [
        {
          id: "file-1",
          url: "https://example.com/a.png",
          fileType: "image",
          name: "a.png",
          createdAt: "2026-01-01T00:00:00.000Z",
          lastUpdatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    };

    const richServer = startServer({ object: richObject });
    const richCtx = createInProcessRuntime({
      env: { CAPACITIES_API_URL: richServer.url, CAPACITIES_API_TOKEN: richServer.validToken },
    });
    expect(await runCli(["object", "get", OBJECT_FIXTURE.id, "--pretty"], richCtx.runtime)).toBe(
      ExitCode.Success,
    );
    const out = richCtx.stdout();
    expect(out).toContain("Files");
    expect(out).toContain("https://example.com");
    expect(out).toContain("2026-01-01 -> 2026-01-02");
    expect(out).toContain("Alpha, Beta");
    expect(out).toContain("Rich note");
    expect(out).toContain("(empty)");
    expect(out).toContain("(none)");

    const mismatchServer = startServer({ object: { bad: "payload" } });
    const mismatchCtx = createInProcessRuntime({
      env: {
        CAPACITIES_API_URL: mismatchServer.url,
        CAPACITIES_API_TOKEN: mismatchServer.validToken,
      },
    });
    expect(
      await runCli(["object", "get", OBJECT_FIXTURE.id, "--pretty"], mismatchCtx.runtime),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(mismatchCtx.stdout())).toEqual({ bad: "payload" });
    expect(mismatchCtx.stderr()).toContain("did not match the expected SDK schema");
  });

  test("object create handles flags, --data conflicts, --dry-run, and --pretty output", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const createCtx = createInProcessRuntime({ env });
    expect(
      await runCli(
        [
          "object",
          "create",
          "--structure-id",
          "RootPage",
          "--title",
          "New Page",
          "--collection",
          "f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01",
          "--pretty",
        ],
        createCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(createCtx.stdout()).toContain("Created object");
    expect(createCtx.stdout()).toContain(CREATED_OBJECT_FIXTURE.id);

    const collectionConflict = createInProcessRuntime({ env });
    expect(
      await runCli(
        [
          "object",
          "create",
          "--collection",
          "f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01",
          "--data",
          '{"structureId":"RootPage","collections":[]}',
        ],
        collectionConflict.runtime,
      ),
    ).toBe(ExitCode.Usage);
    expect(JSON.parse(collectionConflict.stderr()).error.details.field).toBe("collections");

    const titleConflict = createInProcessRuntime({ env });
    expect(
      await runCli(
        [
          "object",
          "create",
          "--title",
          "Conflict",
          "--data",
          '{"structureId":"RootPage","properties":{"title":{"type":"title","title":{"value":"A"}}}}',
        ],
        titleConflict.runtime,
      ),
    ).toBe(ExitCode.Usage);
    expect(JSON.parse(titleConflict.stderr()).error.details.field).toBe("properties.title");

    const badProps = createInProcessRuntime({ env });
    expect(
      await runCli(
        [
          "object",
          "create",
          "--title",
          "X",
          "--data",
          '{"structureId":"RootPage","properties":123}',
        ],
        badProps.runtime,
      ),
    ).toBe(ExitCode.Usage);

    const dryRun = createInProcessRuntime();
    expect(
      await runCli(
        ["object", "create", "--structure-id", "RootPage", "--title", "Preview", "--dry-run"],
        dryRun.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(dryRun.stdout()).dryRun).toBe(true);
    expect(server.requests).toHaveLength(1);
  });

  test("object update supports flags, validation errors, deleteRequested rules, and --pretty", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const updated = createInProcessRuntime({ env });
    expect(
      await runCli(
        ["object", "update", OBJECT_FIXTURE.id, "--title", "Updated Title", "--pretty"],
        updated.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(updated.stdout()).toContain("Updated object");
    expect(updated.stdout()).toContain(UPDATED_OBJECT_FIXTURE.id);

    const emptyUpdate = createInProcessRuntime({ env });
    expect(await runCli(["object", "update", OBJECT_FIXTURE.id], emptyUpdate.runtime)).toBe(
      ExitCode.Usage,
    );

    const forbiddenDelete = createInProcessRuntime({ env });
    expect(
      await runCli(
        ["object", "update", OBJECT_FIXTURE.id, "--data", '{"deleteRequested":true}'],
        forbiddenDelete.runtime,
      ),
    ).toBe(ExitCode.Usage);
    expect(JSON.parse(forbiddenDelete.stderr()).error.nextSteps[0].command).toContain(
      `object delete ${OBJECT_FIXTURE.id}`,
    );

    const mismatchServer = startServer({ updatedObject: { unexpected: "shape" } });
    const mismatchCtx = createInProcessRuntime({
      env: {
        CAPACITIES_API_URL: mismatchServer.url,
        CAPACITIES_API_TOKEN: mismatchServer.validToken,
      },
    });
    expect(
      await runCli(
        ["object", "update", OBJECT_FIXTURE.id, "--data", '{"deleteRequested":false}'],
        mismatchCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(mismatchCtx.stdout())).toEqual({
      changed: true,
      unexpected: "shape",
    });

    const arrayMismatchServer = startServer({ updatedObject: ["unexpected"] });
    const arrayMismatchCtx = createInProcessRuntime({
      env: {
        CAPACITIES_API_URL: arrayMismatchServer.url,
        CAPACITIES_API_TOKEN: arrayMismatchServer.validToken,
      },
    });
    expect(
      await runCli(
        ["object", "update", OBJECT_FIXTURE.id, "--data", '{"deleteRequested":false}'],
        arrayMismatchCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(arrayMismatchCtx.stdout())).toEqual({
      changed: true,
      data: ["unexpected"],
    });
  });

  test("object delete handles confirmation, --yes, --hard, --dry-run, and --pretty", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const missingConfirm = createInProcessRuntime({ env });
    expect(await runCli(["object", "delete", OBJECT_FIXTURE.id], missingConfirm.runtime)).toBe(
      ExitCode.ConfirmationRequired,
    );

    const interactiveHard = createInProcessRuntime({
      env,
      stdinTTY: true,
      stderrTTY: true,
      stdinText: "y",
    });
    expect(
      await runCli(
        ["object", "delete", OBJECT_FIXTURE.id, "--hard", "--pretty"],
        interactiveHard.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(interactiveHard.stdout()).toContain("Permanently deleted object");

    const interactiveSoft = createInProcessRuntime({
      env,
      stdinTTY: true,
      stderrTTY: true,
      stdinText: "yes",
    });
    expect(
      await runCli(["object", "delete", OBJECT_FIXTURE.id, "--pretty"], interactiveSoft.runtime),
    ).toBe(ExitCode.Success);
    expect(interactiveSoft.stdout()).toContain("Moved object to trash");
    expect(server.requests).toHaveLength(2);
  });

  test("object create-url supports flags, description conflict, --dry-run, and --pretty", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const created = createInProcessRuntime({ env });
    expect(
      await runCli(
        [
          "object",
          "create-url",
          "https://example.com/article",
          "--title",
          "Example article",
          "--description",
          "Summary",
          "--markdown",
          "Notes",
          "--pretty",
        ],
        created.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(created.stdout()).toContain("Captured URL object");
    expect(created.stdout()).toContain(URL_OBJECT_FIXTURE.id);

    const descConflict = createInProcessRuntime({ env });
    expect(
      await runCli(
        [
          "object",
          "create-url",
          "--description",
          "New",
          "--data",
          '{"url":"https://example.com/article","properties":{"description":{"type":"text","text":{"value":"Old"}}}}',
        ],
        descConflict.runtime,
      ),
    ).toBe(ExitCode.Usage);
    expect(JSON.parse(descConflict.stderr()).error.details.field).toBe("properties.description");

    const dryRun = createInProcessRuntime();
    expect(
      await runCli(
        ["object", "create-url", "https://example.com/article", "--dry-run"],
        dryRun.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(dryRun.stdout()).request.method).toBe("POST");
  });
});
