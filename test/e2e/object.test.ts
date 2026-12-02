import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExitCode } from "../../src/core/exit-codes";
import {
  CREATED_OBJECT_FIXTURE,
  OBJECT_FIXTURE,
  UPDATED_OBJECT_FIXTURE,
  URL_OBJECT_FIXTURE,
} from "../fixtures/api";
import { type FakeCapacitiesServer, startFakeCapacitiesServer } from "./fake-server";
import { runCliSubprocess } from "./runner";

const servers: FakeCapacitiesServer[] = [];
const tempDirs: string[] = [];

function startServer(options?: Parameters<typeof startFakeCapacitiesServer>[0]) {
  const server = startFakeCapacitiesServer(options);
  servers.push(server);
  return server;
}

function createTempJsonFile(filename: string, data: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "capacities-object-e2e-"));
  tempDirs.push(dir);
  const filePath = join(dir, filename);
  writeFileSync(filePath, JSON.stringify(data), "utf8");
  return filePath;
}

afterEach(() => {
  while (servers.length > 0) {
    servers.pop()?.stop();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("object get (subprocess e2e)", () => {
  test("returns exact object JSON matching the API fixture", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: ["object", "get", OBJECT_FIXTURE.id, "--json"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual(OBJECT_FIXTURE);
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.method).toBe("GET");
    expect(server.requests[0]?.pathname).toBe("/object");
    expect(server.requests[0]?.search).toBe(`?id=${OBJECT_FIXTURE.id}`);
  });

  test("renders readable summary and properties in --pretty mode without ANSI codes when piped", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: ["object", "get", OBJECT_FIXTURE.id, "--pretty"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain(OBJECT_FIXTURE.id);
    expect(result.stdout).toContain(OBJECT_FIXTURE.structureId);
    expect(result.stdout).toContain("Designing Data-Intensive Applications");
    expect(result.stdout).toContain("Martin Kleppmann");
    expect(result.stdout).toContain("Reading");
    // biome-ignore lint/suspicious/noControlCharactersInRegex: verify no ANSI escape sequences
    expect(result.stdout).not.toMatch(/\u001b\[/);
  });

  test("supports --fields selection and rejects unknown fields before sending a request", async () => {
    const server = startServer();
    const ok = await runCliSubprocess({
      argv: ["object", "get", OBJECT_FIXTURE.id, "--fields", "id,structureId,properties.title"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(ok.exitCode).toBe(ExitCode.Success);
    expect(ok.stderr).toBe("");
    expect(JSON.parse(ok.stdout)).toEqual({
      id: OBJECT_FIXTURE.id,
      structureId: OBJECT_FIXTURE.structureId,
      properties: {
        title: OBJECT_FIXTURE.properties.title,
      },
    });
    expect(server.requests).toHaveLength(1);

    const bad = await runCliSubprocess({
      argv: ["object", "get", OBJECT_FIXTURE.id, "--fields", "nope"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(bad.exitCode).toBe(ExitCode.Usage);
    expect(bad.stdout).toBe("");
    const parsed = JSON.parse(bad.stderr);
    expect(parsed.error.code).toBe("usage_error");
    expect(parsed.error.hint).toContain("id");
    expect(server.requests).toHaveLength(1);
  });

  test("rejects traversal, control characters, and non-UUID IDs locally with zero requests", async () => {
    const server = startServer();
    for (const badId of ["../space", "abc/def", `${OBJECT_FIXTURE.id}\u200b`, "not-a-uuid"]) {
      const result = await runCliSubprocess({
        argv: ["object", "get", badId],
        env: {
          CAPACITIES_API_URL: server.url,
          CAPACITIES_API_TOKEN: server.validToken,
        },
      });

      expect(result.exitCode).toBe(ExitCode.Usage);
      expect(result.stdout).toBe("");
      const parsed = JSON.parse(result.stderr);
      expect(parsed.error.code).toBe("invalid_input");
      expect(parsed.error.exitCode).toBe(ExitCode.Usage);
    }
    expect(server.requests).toHaveLength(0);
  });

  test("maps HTTP 404 cap_not_found to not_found (exit code 4)", async () => {
    const server = startServer({
      handler: (_req, url) =>
        url.pathname === "/object"
          ? Response.json({ code: "cap_not_found", message: "Object not found." }, { status: 404 })
          : undefined,
    });
    const result = await runCliSubprocess({
      argv: ["object", "get", OBJECT_FIXTURE.id],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.NotFound);
    expect(result.stdout).toBe("");
    const parsed = JSON.parse(result.stderr);
    expect(parsed.error.code).toBe("not_found");
    expect(parsed.error.exitCode).toBe(ExitCode.NotFound);
    expect(parsed.error.details.apiCode).toBe("cap_not_found");
    expect(parsed.error.details.status).toBe(404);
  });

  test("rejects invalid token without leaking token in stderr", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: ["object", "get", OBJECT_FIXTURE.id],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: "cap-api-secret-object-leak-check",
      },
    });

    expect(result.exitCode).toBe(ExitCode.Auth);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain("secret-object-leak-check");
    const parsed = JSON.parse(result.stderr);
    expect(parsed.error.code).toBe("not_authenticated");
    expect(parsed.error.exitCode).toBe(ExitCode.Auth);
  });

  test("handles response_schema_mismatch gracefully in --pretty mode without crashing", async () => {
    const rawUnexpected = { id: "not-a-uuid", unexpected: true };
    const server = startServer({ object: rawUnexpected });
    const result = await runCliSubprocess({
      argv: ["object", "get", OBJECT_FIXTURE.id, "--pretty"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toContain("Warning:");
    expect(JSON.parse(result.stdout)).toEqual(rawUnexpected);
  });
});

describe("object create (subprocess e2e)", () => {
  test("creates an object using convenience flags and returns changed: true", async () => {
    const server = startServer();
    const collectionA = "f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01";
    const collectionB = "c7f2f2b1-25b8-42c2-b2f7-69c92b0df312";
    const result = await runCliSubprocess({
      argv: [
        "object",
        "create",
        "--structure-id",
        "RootPage",
        "--title",
        "Meeting Notes",
        "--collection",
        collectionA,
        "--collection",
        collectionB,
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({
      changed: true,
      ...CREATED_OBJECT_FIXTURE,
    });
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.method).toBe("POST");
    expect(server.requests[0]?.pathname).toBe("/object");
    expect(JSON.parse(server.requests[0]?.body ?? "{}")).toEqual({
      structureId: "RootPage",
      collections: [collectionA, collectionB],
      properties: {
        title: { type: "title", title: { value: "Meeting Notes" } },
      },
    });
  });

  test("accepts --data as inline JSON, @file, and standard input (-)", async () => {
    const server = startServer();
    const payload = {
      structureId: "RootPage",
      properties: {
        title: { type: "title", title: { value: "From Data" } },
      },
    };

    const inlineRun = await runCliSubprocess({
      argv: ["object", "create", "--data", JSON.stringify(payload)],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(inlineRun.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(inlineRun.stdout)).toEqual({ changed: true, ...CREATED_OBJECT_FIXTURE });

    const filePath = createTempJsonFile("create-object.json", payload);
    const fileRun = await runCliSubprocess({
      argv: ["object", "create", "--data", `@${filePath}`],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(fileRun.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(fileRun.stdout)).toEqual({ changed: true, ...CREATED_OBJECT_FIXTURE });

    const stdinRun = await runCliSubprocess({
      argv: ["object", "create", "--data", "-"],
      stdin: JSON.stringify(payload),
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(stdinRun.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(stdinRun.stdout)).toEqual({ changed: true, ...CREATED_OBJECT_FIXTURE });
    expect(server.requests).toHaveLength(3);
    expect(JSON.parse(server.requests[2]?.body ?? "{}")).toEqual(payload);
  });

  test("rejects conflicts between convenience flags and --data before any network call", async () => {
    const server = startServer();

    const structureConflict = await runCliSubprocess({
      argv: [
        "object",
        "create",
        "--structure-id",
        "RootPage",
        "--data",
        '{"structureId":"RootTask"}',
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(structureConflict.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(structureConflict.stderr).error.code).toBe("usage_error");
    expect(JSON.parse(structureConflict.stderr).error.message).toContain("structureId");

    const titleConflict = await runCliSubprocess({
      argv: [
        "object",
        "create",
        "--title",
        "A",
        "--data",
        '{"structureId":"RootPage","properties":{"title":{"type":"title","title":{"value":"B"}}}}',
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(titleConflict.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(titleConflict.stderr).error.code).toBe("usage_error");
    expect(JSON.parse(titleConflict.stderr).error.message).toContain("properties.title");

    const collectionConflict = await runCliSubprocess({
      argv: [
        "object",
        "create",
        "--collection",
        "f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01",
        "--data",
        '{"structureId":"RootPage","collections":["c7f2f2b1-25b8-42c2-b2f7-69c92b0df312"]}',
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(collectionConflict.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(collectionConflict.stderr).error.code).toBe("usage_error");
    expect(JSON.parse(collectionConflict.stderr).error.message).toContain("collections");

    expect(server.requests).toHaveLength(0);
  });

  test("supports --dry-run offline without a token or network call", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: ["object", "create", "--structure-id", "RootPage", "--title", "Preview", "--dry-run"],
      env: {
        CAPACITIES_API_URL: server.url,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(server.requests).toHaveLength(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.dryRun).toBeTrue();
    expect(parsed.request.method).toBe("POST");
    expect(parsed.request.url).toBe(`${server.url}/object`);
    expect(parsed.request.headers.Authorization).toBe("Bearer ***");
    expect(parsed.request.body).toEqual({
      structureId: "RootPage",
      properties: {
        title: { type: "title", title: { value: "Preview" } },
      },
    });
  });

  test("validates input locally and maps HTTP 402 quota_reached to exit code 6", async () => {
    const server = startServer({
      handler: (req, url) =>
        req.method === "POST" && url.pathname === "/object"
          ? Response.json(
              { code: "cap_object_creation_quota_reached", message: "Daily object quota reached." },
              { status: 402 },
            )
          : undefined,
    });

    const invalid = await runCliSubprocess({
      argv: ["object", "create", "--structure-id", "../bad", "--dry-run"],
      env: { CAPACITIES_API_URL: server.url },
    });
    expect(invalid.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(invalid.stderr).error.code).toBe("invalid_input");
    expect(server.requests).toHaveLength(0);

    const quota = await runCliSubprocess({
      argv: ["object", "create", "--structure-id", "RootPage", "--title", "Over Limit"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(quota.exitCode).toBe(ExitCode.QuotaReached);
    expect(quota.stdout).toBe("");
    const parsed = JSON.parse(quota.stderr);
    expect(parsed.error.code).toBe("quota_reached");
    expect(parsed.error.exitCode).toBe(ExitCode.QuotaReached);
  });

  test("does not silently convert non-API top-level keys in --data and reports nested conflict before missing-field validation", async () => {
    const server = startServer();

    // Non-API top-level `title` inside --data must NOT be rewritten into properties.title.
    const rawTopLevelTitle = await runCliSubprocess({
      argv: ["object", "create", "--data", '{"structureId":"RootPage","title":"Wrong Shape"}'],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(rawTopLevelTitle.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(server.requests[0]?.body ?? "{}")).toEqual({
      structureId: "RootPage",
    });

    // Nested conflict (--title + properties.title in --data) fails with usage_error even if
    // structureId is missing or properties.title has a malformed value.
    const conflictWithMissingField = await runCliSubprocess({
      argv: [
        "object",
        "create",
        "--title",
        "A",
        "--data",
        '{"properties":{"title":"wrong-shape"}}',
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(conflictWithMissingField.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(conflictWithMissingField.stderr).error.code).toBe("usage_error");
    expect(JSON.parse(conflictWithMissingField.stderr).error.message).toContain("properties.title");

    // Non-conflicting sibling properties merge cleanly when --title is combined with --data.
    const siblingMerge = await runCliSubprocess({
      argv: [
        "object",
        "create",
        "--structure-id",
        "RootPage",
        "--title",
        "Combined Title",
        "--data",
        '{"properties":{"author":{"type":"text","text":{"value":"Martin Kleppmann"}}}}',
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(siblingMerge.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(server.requests[1]?.body ?? "{}")).toEqual({
      structureId: "RootPage",
      properties: {
        author: { type: "text", text: { value: "Martin Kleppmann" } },
        title: { type: "title", title: { value: "Combined Title" } },
      },
    });
  });

  test("preserves changed: true on response_schema_mismatch for object, null, and array payloads and renders --pretty", async () => {
    const mismatchedObjServer = startServer({
      createdObject: { id: "not-a-uuid", changed: false, futureField: 1 },
    });
    const objRes = await runCliSubprocess({
      argv: ["object", "create", "--structure-id", "RootPage"],
      env: {
        CAPACITIES_API_URL: mismatchedObjServer.url,
        CAPACITIES_API_TOKEN: mismatchedObjServer.validToken,
      },
    });
    expect(objRes.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(objRes.stderr).warning.code).toBe("response_schema_mismatch");
    expect(JSON.parse(objRes.stdout)).toEqual({
      id: "not-a-uuid",
      changed: true,
      futureField: 1,
    });

    const nullServer = startServer({ createdObject: null });
    const nullRes = await runCliSubprocess({
      argv: ["object", "create", "--structure-id", "RootPage"],
      env: {
        CAPACITIES_API_URL: nullServer.url,
        CAPACITIES_API_TOKEN: nullServer.validToken,
      },
    });
    expect(nullRes.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(nullRes.stderr).warning.code).toBe("response_schema_mismatch");
    expect(JSON.parse(nullRes.stdout)).toEqual({ changed: true, data: null });

    const arrayServer = startServer({ createdObject: ["unexpected"] });
    const arrayRes = await runCliSubprocess({
      argv: ["object", "create", "--structure-id", "RootPage"],
      env: {
        CAPACITIES_API_URL: arrayServer.url,
        CAPACITIES_API_TOKEN: arrayServer.validToken,
      },
    });
    expect(arrayRes.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(arrayRes.stderr).warning.code).toBe("response_schema_mismatch");
    expect(JSON.parse(arrayRes.stdout)).toEqual({ changed: true, data: ["unexpected"] });

    const prettyServer = startServer();
    const prettyRes = await runCliSubprocess({
      argv: ["object", "create", "--structure-id", "RootPage", "--pretty"],
      env: {
        CAPACITIES_API_URL: prettyServer.url,
        CAPACITIES_API_TOKEN: prettyServer.validToken,
      },
    });
    expect(prettyRes.exitCode).toBe(ExitCode.Success);
    expect(prettyRes.stderr).toBe("");
    expect(prettyRes.stdout).toContain("Created object");
    expect(prettyRes.stdout).toContain(CREATED_OBJECT_FIXTURE.id);
  });
});

describe("object update (subprocess e2e)", () => {
  test("updates an object via convenience flags, --data, and rejects flag/--data conflicts", async () => {
    const server = startServer();
    const flagRun = await runCliSubprocess({
      argv: ["object", "update", OBJECT_FIXTURE.id, "--title", "Updated Title"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(flagRun.exitCode).toBe(ExitCode.Success);
    expect(flagRun.stderr).toBe("");
    expect(JSON.parse(flagRun.stdout)).toEqual({
      changed: true,
      ...UPDATED_OBJECT_FIXTURE,
    });
    expect(server.requests[0]?.method).toBe("PATCH");
    expect(server.requests[0]?.pathname).toBe("/object");
    expect(JSON.parse(server.requests[0]?.body ?? "{}")).toEqual({
      id: OBJECT_FIXTURE.id,
      properties: {
        title: { type: "title", title: { value: "Updated Title" } },
      },
    });

    const titleConflict = await runCliSubprocess({
      argv: [
        "object",
        "update",
        OBJECT_FIXTURE.id,
        "--title",
        "A",
        "--data",
        '{"properties":{"title":{"type":"title","title":{"value":"B"}}}}',
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(titleConflict.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(titleConflict.stderr).error.code).toBe("usage_error");
    expect(JSON.parse(titleConflict.stderr).error.message).toContain("properties.title");

    const collectionConflict = await runCliSubprocess({
      argv: [
        "object",
        "update",
        OBJECT_FIXTURE.id,
        "--collection",
        "1c7d4160-b2cc-4f88-90b5-58281c74d92b",
        "--data",
        '{"collections":[]}',
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(collectionConflict.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(collectionConflict.stderr).error.code).toBe("usage_error");
    expect(JSON.parse(collectionConflict.stderr).error.message).toContain("collections");

    // Successful properties update via --data and sibling merge with --title.
    const dataRun = await runCliSubprocess({
      argv: [
        "object",
        "update",
        OBJECT_FIXTURE.id,
        "--data",
        '{"properties":{"author":{"type":"text","text":{"value":"Martin Kleppmann"}}}}',
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(dataRun.exitCode).toBe(ExitCode.Success);
    expect(dataRun.stderr).toBe("");
    expect(JSON.parse(dataRun.stdout)).toEqual({
      changed: true,
      ...UPDATED_OBJECT_FIXTURE,
    });
    expect(JSON.parse(server.requests[1]?.body ?? "{}")).toEqual({
      id: OBJECT_FIXTURE.id,
      properties: {
        author: { type: "text", text: { value: "Martin Kleppmann" } },
      },
    });

    const mergedRun = await runCliSubprocess({
      argv: [
        "object",
        "update",
        OBJECT_FIXTURE.id,
        "--title",
        "Updated Title",
        "--data",
        '{"properties":{"author":{"type":"text","text":{"value":"Martin Kleppmann"}}}}',
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(mergedRun.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(server.requests[2]?.body ?? "{}")).toEqual({
      id: OBJECT_FIXTURE.id,
      properties: {
        author: { type: "text", text: { value: "Martin Kleppmann" } },
        title: { type: "title", title: { value: "Updated Title" } },
      },
    });

    // Non-API top-level `title` inside --data must be rejected (empty update payload).
    const badDataKey = await runCliSubprocess({
      argv: ["object", "update", OBJECT_FIXTURE.id, "--data", '{"title":"Wrong Shape"}'],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(badDataKey.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(badDataKey.stderr).error.code).toBe("invalid_input");

    const prettyRun = await runCliSubprocess({
      argv: ["object", "update", OBJECT_FIXTURE.id, "--title", "Updated Title", "--pretty"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(prettyRun.exitCode).toBe(ExitCode.Success);
    expect(prettyRun.stderr).toBe("");
    expect(prettyRun.stdout).toContain("Updated object");
    expect(prettyRun.stdout).toContain(UPDATED_OBJECT_FIXTURE.id);

    expect(server.requests).toHaveLength(4);
  });

  test.each([null, ["unexpected"]] as unknown[])(
    "wraps non-object schema-mismatch payload %p with changed: true on object update",
    async (rawPayload) => {
      const server = startServer({ updatedObject: rawPayload });
      const result = await runCliSubprocess({
        argv: ["object", "update", OBJECT_FIXTURE.id, "--title", "Updated Title"],
        env: {
          CAPACITIES_API_URL: server.url,
          CAPACITIES_API_TOKEN: server.validToken,
        },
      });

      expect(result.exitCode).toBe(ExitCode.Success);
      expect(JSON.parse(result.stderr).warning.code).toBe("response_schema_mismatch");
      expect(JSON.parse(result.stdout)).toEqual({ changed: true, data: rawPayload });
    },
  );

  test("rejects empty updates and conflicting id in --data locally", async () => {
    const server = startServer();

    const emptyRun = await runCliSubprocess({
      argv: ["object", "update", OBJECT_FIXTURE.id],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(emptyRun.exitCode).toBe(ExitCode.Usage);
    expect(emptyRun.stdout).toBe("");
    expect(JSON.parse(emptyRun.stderr).error.code).toBe("invalid_input");

    const idConflict = await runCliSubprocess({
      argv: [
        "object",
        "update",
        OBJECT_FIXTURE.id,
        "--data",
        '{"id":"00000000-0000-4000-8000-000000000001","collections":[]}',
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(idConflict.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(idConflict.stderr).error.code).toBe("usage_error");
    expect(JSON.parse(idConflict.stderr).error.message).toContain("id");
    expect(server.requests).toHaveLength(0);
  });

  test("rejects deleteRequested: true (even with --dry-run) and directs caller to object delete", async () => {
    const server = startServer();
    for (const extraArgs of [[], ["--dry-run"]]) {
      const result = await runCliSubprocess({
        argv: [
          "object",
          "update",
          OBJECT_FIXTURE.id,
          "--data",
          '{"deleteRequested":true}',
          ...extraArgs,
        ],
        env: {
          CAPACITIES_API_URL: server.url,
          CAPACITIES_API_TOKEN: server.validToken,
        },
      });

      expect(result.exitCode).toBe(ExitCode.Usage);
      expect(result.stdout).toBe("");
      const parsed = JSON.parse(result.stderr);
      expect(parsed.error.code).toBe("invalid_input");
      expect(parsed.error.nextSteps[0]?.command).toBe(
        `capacities object delete ${OBJECT_FIXTURE.id}`,
      );
    }
    expect(server.requests).toHaveLength(0);
  });

  test("allows deleteRequested: false to restore a trashed object and supports offline --dry-run", async () => {
    const server = startServer();
    const restoreRun = await runCliSubprocess({
      argv: ["object", "update", OBJECT_FIXTURE.id, "--data", '{"deleteRequested":false}'],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(restoreRun.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(restoreRun.stdout)).toEqual({
      changed: true,
      ...UPDATED_OBJECT_FIXTURE,
    });
    expect(JSON.parse(server.requests[0]?.body ?? "{}")).toEqual({
      id: OBJECT_FIXTURE.id,
      deleteRequested: false,
    });

    const dryRun = await runCliSubprocess({
      argv: ["object", "update", OBJECT_FIXTURE.id, "--title", "Preview", "--dry-run"],
      env: { CAPACITIES_API_URL: server.url },
    });
    expect(dryRun.exitCode).toBe(ExitCode.Success);
    expect(server.requests).toHaveLength(1);
    const preview = JSON.parse(dryRun.stdout);
    expect(preview.dryRun).toBeTrue();
    expect(preview.request.method).toBe("PATCH");
    expect(preview.request.url).toBe(`${server.url}/object`);
  });
});

describe("object delete (subprocess e2e)", () => {
  test("fails with confirmation_required (exit code 9) when non-interactive without --yes for soft and --hard", async () => {
    const server = startServer();

    for (const extraArgs of [[], ["--hard"]]) {
      const result = await runCliSubprocess({
        argv: ["object", "delete", OBJECT_FIXTURE.id, ...extraArgs],
        env: {
          CAPACITIES_API_URL: server.url,
          CAPACITIES_API_TOKEN: server.validToken,
        },
      });

      expect(result.exitCode).toBe(ExitCode.ConfirmationRequired);
      expect(result.stdout).toBe("");
      const parsed = JSON.parse(result.stderr);
      expect(parsed.error.code).toBe("confirmation_required");
      expect(parsed.error.exitCode).toBe(ExitCode.ConfirmationRequired);
      expect(parsed.error.details.argv).toEqual([
        "capacities",
        "object",
        "delete",
        OBJECT_FIXTURE.id,
        ...extraArgs,
        "--yes",
      ]);
      expect(parsed.error.nextSteps[0]?.command).toContain("--yes");
    }

    expect(server.requests).toHaveLength(0);
  });

  test("soft deletes by default, handles empty 200 OK cleanly, and passes hardDelete=true with --hard", async () => {
    const server = startServer();

    const soft = await runCliSubprocess({
      argv: ["object", "delete", OBJECT_FIXTURE.id, "--yes"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(soft.exitCode).toBe(ExitCode.Success);
    expect(soft.stderr).toBe("");
    expect(JSON.parse(soft.stdout)).toEqual({
      changed: true,
      id: OBJECT_FIXTURE.id,
      hardDelete: false,
    });
    expect(server.requests[0]?.method).toBe("DELETE");
    expect(server.requests[0]?.pathname).toBe("/object");
    expect(server.requests[0]?.search).toBe(`?id=${OBJECT_FIXTURE.id}`);

    const hard = await runCliSubprocess({
      argv: ["object", "delete", OBJECT_FIXTURE.id, "--hard", "--yes"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(hard.exitCode).toBe(ExitCode.Success);
    expect(hard.stderr).toBe("");
    expect(JSON.parse(hard.stdout)).toEqual({
      changed: true,
      id: OBJECT_FIXTURE.id,
      hardDelete: true,
    });
    expect(server.requests[1]?.method).toBe("DELETE");
    expect(server.requests[1]?.search).toBe(`?id=${OBJECT_FIXTURE.id}&hardDelete=true`);

    const prettySoft = await runCliSubprocess({
      argv: ["object", "delete", OBJECT_FIXTURE.id, "--yes", "--pretty"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(prettySoft.exitCode).toBe(ExitCode.Success);
    expect(prettySoft.stdout).toContain("Moved object to trash");
    expect(prettySoft.stdout).toContain(OBJECT_FIXTURE.id);

    const prettyHard = await runCliSubprocess({
      argv: ["object", "delete", OBJECT_FIXTURE.id, "--hard", "--yes", "--pretty"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(prettyHard.exitCode).toBe(ExitCode.Success);
    expect(prettyHard.stdout).toContain("Permanently deleted object");
    expect(prettyHard.stdout).toContain(OBJECT_FIXTURE.id);
  });

  test("supports --dry-run offline without --yes or token", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: ["object", "delete", OBJECT_FIXTURE.id, "--hard", "--dry-run"],
      env: { CAPACITIES_API_URL: server.url },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(server.requests).toHaveLength(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.dryRun).toBeTrue();
    expect(parsed.request.method).toBe("DELETE");
    expect(parsed.request.url).toBe(`${server.url}/object?id=${OBJECT_FIXTURE.id}&hardDelete=true`);
    expect(parsed.request.query).toEqual({ id: OBJECT_FIXTURE.id, hardDelete: "true" });
  });
});

describe("object create-url (subprocess e2e)", () => {
  test("captures a URL using positional argument and convenience flags", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: [
        "object",
        "create-url",
        "https://example.com/article",
        "--title",
        "Example article",
        "--description",
        "A short summary",
        "--markdown",
        "Notes about this article",
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({
      changed: true,
      ...URL_OBJECT_FIXTURE,
    });
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.method).toBe("POST");
    expect(server.requests[0]?.pathname).toBe("/object/url");
    expect(JSON.parse(server.requests[0]?.body ?? "{}")).toEqual({
      url: "https://example.com/article",
      markdown: "Notes about this article",
      properties: {
        title: { type: "title", title: { value: "Example article" } },
        description: { type: "text", text: { value: "A short summary" } },
      },
    });
  });

  test("accepts --data without positional URL and rejects conflicting url/properties", async () => {
    const server = startServer();
    const ok = await runCliSubprocess({
      argv: [
        "object",
        "create-url",
        "--data",
        '{"url":"https://example.com/article","markdown":"Notes"}',
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(ok.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(ok.stdout)).toEqual({ changed: true, ...URL_OBJECT_FIXTURE });
    expect(server.requests).toHaveLength(1);

    const urlConflict = await runCliSubprocess({
      argv: [
        "object",
        "create-url",
        "https://example.com/a",
        "--data",
        '{"url":"https://example.com/b"}',
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(urlConflict.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(urlConflict.stderr).error.code).toBe("usage_error");
    expect(JSON.parse(urlConflict.stderr).error.message).toContain("url");

    const titleConflict = await runCliSubprocess({
      argv: [
        "object",
        "create-url",
        "--title",
        "A",
        "--data",
        '{"url":"https://example.com/a","properties":{"title":{"type":"title","title":{"value":"B"}}}}',
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(titleConflict.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(titleConflict.stderr).error.code).toBe("usage_error");
    expect(JSON.parse(titleConflict.stderr).error.message).toContain("properties.title");

    const descriptionConflict = await runCliSubprocess({
      argv: [
        "object",
        "create-url",
        "--description",
        "A",
        "--data",
        '{"url":"https://example.com/a","properties":{"description":{"type":"text","text":{"value":"B"}}}}',
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(descriptionConflict.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(descriptionConflict.stderr).error.code).toBe("usage_error");
    expect(JSON.parse(descriptionConflict.stderr).error.message).toContain(
      "properties.description",
    );

    // Sibling property merge (--title flag + properties.description in --data) + --pretty.
    const siblingMerge = await runCliSubprocess({
      argv: [
        "object",
        "create-url",
        "https://example.com/article",
        "--title",
        "Example article",
        "--data",
        '{"properties":{"description":{"type":"text","text":{"value":"A short summary"}}}}',
        "--pretty",
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(siblingMerge.exitCode).toBe(ExitCode.Success);
    expect(siblingMerge.stderr).toBe("");
    expect(siblingMerge.stdout).toContain("Captured URL object");
    expect(JSON.parse(server.requests[1]?.body ?? "{}")).toEqual({
      url: "https://example.com/article",
      properties: {
        description: { type: "text", text: { value: "A short summary" } },
        title: { type: "title", title: { value: "Example article" } },
      },
    });

    expect(server.requests).toHaveLength(2);
  });

  test("validates URL syntax and markdown/blocks mutual exclusion locally", async () => {
    const server = startServer();

    const invalidUrl = await runCliSubprocess({
      argv: ["object", "create-url", "not-a-url"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(invalidUrl.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(invalidUrl.stderr).error.code).toBe("invalid_input");

    const bothNotes = await runCliSubprocess({
      argv: [
        "object",
        "create-url",
        "--data",
        '{"url":"https://example.com/article","markdown":"Notes","blocks":{"media_notes":[]}}',
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(bothNotes.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(bothNotes.stderr).error.code).toBe("invalid_input");
    expect(server.requests).toHaveLength(0);
  });

  test("supports --dry-run offline without a token and reports HTTP 429 without retrying", async () => {
    const server = startServer({
      handler: (req, url) =>
        req.method === "POST" && url.pathname === "/object/url"
          ? Response.json(
              { code: "cap_rate_limit_exceeded", message: "Too many URL capture requests." },
              {
                status: 429,
                headers: { RateLimit: "limit=10, remaining=0, reset=55" },
              },
            )
          : undefined,
    });

    const dryRun = await runCliSubprocess({
      argv: ["object", "create-url", "https://example.com/article", "--dry-run"],
      env: { CAPACITIES_API_URL: server.url },
    });
    expect(dryRun.exitCode).toBe(ExitCode.Success);
    expect(server.requests).toHaveLength(0);
    const preview = JSON.parse(dryRun.stdout);
    expect(preview.dryRun).toBeTrue();
    expect(preview.request.method).toBe("POST");
    expect(preview.request.url).toBe(`${server.url}/object/url`);

    const rateLimited = await runCliSubprocess({
      argv: ["object", "create-url", "https://example.com/article"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(rateLimited.exitCode).toBe(ExitCode.RateLimited);
    expect(rateLimited.stdout).toBe("");
    expect(server.requests).toHaveLength(1);
    const parsed = JSON.parse(rateLimited.stderr);
    expect(parsed.error.code).toBe("rate_limited");
    expect(parsed.error.retryable).toBeTrue();
    expect(parsed.error.details.retryAfterSeconds).toBe(55);
  });
});
