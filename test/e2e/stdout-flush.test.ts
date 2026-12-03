import { afterEach, describe, expect, test } from "bun:test";
import { listObjectsResponseSchema } from "@capacities/api";
import type { z } from "zod";
import { ExitCode } from "../../src/core/exit-codes";
import { OBJECT_MARKDOWN_FIXTURE } from "../fixtures/api";
import { CURSOR_PAGE_2 } from "../fixtures/objects-pagination";
import { type FakeCapacitiesServer, startFakeCapacitiesServer } from "./fake-server";
import { runCliSubprocess } from "./runner";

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

function makeUuid(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

describe("stdout flushing on exit (subprocess e2e)", () => {
  test("flushes large single-document JSON stdout (>512 KB) completely before exiting", async () => {
    const line = "line of markdown content for stdout flush regression testing.\n";
    const largeMarkdown = `# Large Export\n\n${line.repeat(14_000)}`;
    const expectedPayload = {
      ...OBJECT_MARKDOWN_FIXTURE,
      markdown: largeMarkdown,
    };

    const server = startServer({ objectMarkdown: expectedPayload });
    const result = await runCliSubprocess({
      argv: ["object", "markdown", "get", OBJECT_MARKDOWN_FIXTURE.id, "--json"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(Buffer.byteLength(result.stdout, "utf8")).toBeGreaterThan(512 * 1024);
    expect(result.stdout.endsWith("\n")).toBeTrue();
    expect(JSON.parse(result.stdout)).toEqual(expectedPayload);
  });

  test("flushes large streamed --all NDJSON stdout (>1 MB) completely before exiting", async () => {
    const page1Padding = "a".repeat(32_000);
    const page2Padding = "b".repeat(1_000_000);
    const makeItems = (start: number, count: number, padding: string) =>
      Array.from({ length: count }, (_, offset) => {
        const index = start + offset;
        return {
          id: makeUuid(index),
          structureId: "RootPage",
          title: `Object ${index} ${padding}`,
        };
      });

    const pages: readonly z.output<typeof listObjectsResponseSchema>[] = [
      listObjectsResponseSchema.parse({
        results: makeItems(1, 2, page1Padding),
        nextCursor: CURSOR_PAGE_2,
        hasMore: true,
      }),
      listObjectsResponseSchema.parse({
        results: makeItems(3, 2, page2Padding),
        nextCursor: null,
        hasMore: false,
      }),
    ];

    const server = startServer({ objectListPages: pages });
    const result = await runCliSubprocess({
      argv: ["objects", "structure", "RootPage", "--all"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(Buffer.byteLength(result.stdout, "utf8")).toBeGreaterThan(1024 * 1024);
    expect(result.stdout.endsWith("\n")).toBeTrue();

    const lines = result.stdout.trimEnd().split("\n");
    expect(lines).toHaveLength(4);
    const items = lines.map((line) => JSON.parse(line) as unknown);
    expect(items).toEqual(pages.flatMap((page) => page.results));
  });
});
