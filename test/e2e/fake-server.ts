import { randomUUID } from "node:crypto";
import type { listObjectsResponseSchema, searchObjectsResponseSchema } from "@capacities/api";
import type { z } from "zod";
import {
  APPENDED_BLOCKS_OBJECT_FIXTURE,
  CREATED_OBJECT_FIXTURE,
  CREATED_OBJECT_MARKDOWN_FIXTURE,
  DELETED_BLOCK_OBJECT_FIXTURE,
  MEDIA_OBJECT_FIXTURE,
  MEDIA_UPLOAD_INIT_FIXTURE,
  OBJECT_FIXTURE,
  OBJECT_MARKDOWN_FIXTURE,
  OBJECT_SEARCH_FIXTURE,
  SPACE_FIXTURE,
  SPACE_STRUCTURES_FIXTURE,
  UPDATED_BLOCK_OBJECT_FIXTURE,
  UPDATED_OBJECT_FIXTURE,
  UPDATED_OBJECT_MARKDOWN_FIXTURE,
  URL_OBJECT_FIXTURE,
} from "../fixtures/api";
import {
  CURSOR_PAGE_2,
  CURSOR_PAGE_3,
  OBJECT_LIST_PAGES_FIXTURE,
} from "../fixtures/objects-pagination";

export interface RecordedRequest {
  readonly method: string;
  readonly pathname: string;
  readonly search: string;
  readonly authorization: string | null;
  readonly apiVersion: string | null;
  readonly userAgent: string | null;
  readonly contentType: string | null;
  readonly body: string;
  readonly binaryBody?: Uint8Array;
}

export interface FakeMediaUploadFailureRule {
  /** Trigger failure on a 1-based part number, `"complete"`, or `"abort"`. */
  readonly on: number | "complete" | "abort";
  readonly status: number;
  readonly code: string;
  readonly message?: string;
  readonly resetSeconds?: number;
  readonly limit?: number;
  /** Optional delay in milliseconds before responding (for testing timeouts). */
  readonly delayMs?: number;
  /** Fail only the first N matching attempts (defaults to always failing when omitted). */
  readonly times?: number;
}

export interface FakeMediaUploadOptions {
  readonly partSize?: number;
  readonly uploadId?: string;
  readonly expiresAt?: string;
  readonly initResponseOverride?: unknown;
  readonly partResponseOverride?: unknown;
  readonly completedObject?: unknown;
  readonly failRules?: readonly FakeMediaUploadFailureRule[];
  readonly requireExistingSessionForAbort?: boolean;
}

export interface FakeMediaUploadSession {
  readonly id: string;
  status: "pending" | "completed" | "aborted";
  readonly fileName: string;
  readonly fileType: string;
  readonly fileSize: number;
  readonly partSize: number;
  readonly partCount: number;
  readonly expiresAt: string;
  readonly title?: string | undefined;
  readonly collections?: readonly string[] | undefined;
  readonly parts: Map<number, Uint8Array>;
  assembledBytes?: Uint8Array;
}

export interface FakeRateLimitRule {
  /** Trigger HTTP 429 when a request uses this cursor (or `null` for the first page). */
  readonly cursor: string | null;
  readonly resetSeconds?: number;
  readonly limit?: number;
  readonly pathname?: string;
}

export interface FakeCapacitiesServerOptions {
  readonly validToken?: string;
  readonly space?: unknown;
  readonly structures?: unknown;
  readonly object?: unknown;
  readonly createdObject?: unknown;
  readonly updatedObject?: unknown;
  readonly urlObject?: unknown;
  readonly objectMarkdown?: unknown;
  readonly createdObjectMarkdown?: unknown;
  readonly updatedObjectMarkdown?: unknown;
  readonly appendedBlocksObject?: unknown;
  readonly updatedBlockObject?: unknown;
  readonly deletedBlockObject?: unknown;
  readonly searchResults?: z.output<typeof searchObjectsResponseSchema>;
  readonly objectListPages?: readonly z.output<typeof listObjectsResponseSchema>[];
  readonly rateLimitOn?: FakeRateLimitRule;
  readonly mediaUpload?: FakeMediaUploadOptions;
  readonly handler?: (request: Request, url: URL) => Response | Promise<Response> | undefined;
}

export interface FakeCapacitiesServer {
  readonly url: string;
  readonly validToken: string;
  readonly requests: readonly RecordedRequest[];
  readonly mediaUploads: ReadonlyMap<string, FakeMediaUploadSession>;
  stop(): void;
}

export function startFakeCapacitiesServer(
  options: FakeCapacitiesServerOptions = {},
): FakeCapacitiesServer {
  const validToken = options.validToken ?? "cap-api-valid-test-token";
  const space = "space" in options ? options.space : SPACE_FIXTURE;
  const structures = "structures" in options ? options.structures : SPACE_STRUCTURES_FIXTURE;
  const object = "object" in options ? options.object : OBJECT_FIXTURE;
  const createdObject = "createdObject" in options ? options.createdObject : CREATED_OBJECT_FIXTURE;
  const updatedObject = "updatedObject" in options ? options.updatedObject : UPDATED_OBJECT_FIXTURE;
  const urlObject = "urlObject" in options ? options.urlObject : URL_OBJECT_FIXTURE;
  const objectMarkdown =
    "objectMarkdown" in options ? options.objectMarkdown : OBJECT_MARKDOWN_FIXTURE;
  const createdObjectMarkdown =
    "createdObjectMarkdown" in options
      ? options.createdObjectMarkdown
      : CREATED_OBJECT_MARKDOWN_FIXTURE;
  const updatedObjectMarkdown =
    "updatedObjectMarkdown" in options
      ? options.updatedObjectMarkdown
      : UPDATED_OBJECT_MARKDOWN_FIXTURE;
  const appendedBlocksObject =
    "appendedBlocksObject" in options
      ? options.appendedBlocksObject
      : APPENDED_BLOCKS_OBJECT_FIXTURE;
  const updatedBlockObject =
    "updatedBlockObject" in options ? options.updatedBlockObject : UPDATED_BLOCK_OBJECT_FIXTURE;
  const deletedBlockObject =
    "deletedBlockObject" in options ? options.deletedBlockObject : DELETED_BLOCK_OBJECT_FIXTURE;
  const searchResults =
    "searchResults" in options && options.searchResults !== undefined
      ? options.searchResults
      : OBJECT_SEARCH_FIXTURE;
  const objectListPages = options.objectListPages ?? OBJECT_LIST_PAGES_FIXTURE;
  const requests: RecordedRequest[] = [];
  const mediaUploads = new Map<string, FakeMediaUploadSession>();
  const mediaFailCounts = new Map<FakeMediaUploadFailureRule, number>();

  const matchMediaFailRule = async (
    target: number | "complete" | "abort",
  ): Promise<Response | undefined> => {
    for (const rule of options.mediaUpload?.failRules ?? []) {
      if (rule.on !== target) continue;
      const seen = mediaFailCounts.get(rule) ?? 0;
      if (rule.times !== undefined && seen >= rule.times) continue;
      mediaFailCounts.set(rule, seen + 1);
      if (rule.delayMs !== undefined && rule.delayMs > 0) {
        await Bun.sleep(rule.delayMs);
      }
      const headers: Record<string, string> = {};
      if (rule.status === 429) {
        const limit = rule.limit ?? (typeof target === "number" ? 120 : 20);
        const reset = rule.resetSeconds ?? 30;
        headers.RateLimit = `limit=${limit}, remaining=0, reset=${reset}`;
      }
      return Response.json(
        {
          code: rule.code,
          message: rule.message ?? `Simulated media upload failure on ${String(target)}.`,
        },
        { status: rule.status, headers },
      );
    }
    return undefined;
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const contentType = request.headers.get("content-type");
      const isBinary = contentType?.toLowerCase().startsWith("application/octet-stream") === true;
      let body = "";
      let binaryBody: Uint8Array | undefined;
      if (request.method !== "GET" && request.method !== "HEAD") {
        if (isBinary) {
          binaryBody = new Uint8Array(await request.arrayBuffer());
        } else {
          body = await request.text();
        }
      }
      requests.push({
        method: request.method,
        pathname: url.pathname,
        search: url.search,
        authorization: request.headers.get("authorization"),
        apiVersion: request.headers.get("x-capacities-api-version"),
        userAgent: request.headers.get("user-agent"),
        contentType,
        body,
        ...(binaryBody !== undefined && { binaryBody }),
      });

      if (options.handler !== undefined) {
        const custom = await options.handler(request, url);
        if (custom !== undefined) {
          return custom;
        }
      }

      const authHeader = request.headers.get("authorization");
      if (authHeader !== `Bearer ${validToken}`) {
        return Response.json(
          { code: "cap_not_authenticated", message: "Invalid or missing API token." },
          { status: 401 },
        );
      }

      if (request.method === "GET" && url.pathname === "/space") {
        return Response.json(space);
      }

      if (request.method === "GET" && url.pathname === "/space/structures") {
        return Response.json(structures);
      }

      if (request.method === "GET" && url.pathname === "/object") {
        const id = url.searchParams.get("id");
        if (id === null || id === "") {
          return Response.json(
            { code: "cap_invalid_input", message: "Missing required query parameter: id." },
            { status: 400 },
          );
        }
        return Response.json(object);
      }

      if (request.method === "POST" && url.pathname === "/object") {
        return Response.json(createdObject);
      }

      if (request.method === "PATCH" && url.pathname === "/object") {
        return Response.json(updatedObject);
      }

      if (request.method === "DELETE" && url.pathname === "/object") {
        const id = url.searchParams.get("id");
        if (id === null || id === "") {
          return Response.json(
            { code: "cap_invalid_input", message: "Missing required query parameter: id." },
            { status: 400 },
          );
        }
        return new Response("", { status: 200 });
      }

      if (request.method === "POST" && url.pathname === "/object/url") {
        return Response.json(urlObject);
      }

      const parseJsonObject = (raw: string): Record<string, unknown> | undefined => {
        try {
          const parsed: unknown = JSON.parse(raw);
          if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
            return undefined;
          }
          return parsed as Record<string, unknown>;
        } catch {
          return undefined;
        }
      };

      if (request.method === "POST" && url.pathname === "/object/media/upload") {
        const parsed = parseJsonObject(body);
        if (parsed === undefined) {
          return Response.json(
            { code: "cap_invalid_input", message: "Invalid JSON body." },
            { status: 400 },
          );
        }
        const fileName = typeof parsed.fileName === "string" ? parsed.fileName : "";
        const fileSize = typeof parsed.fileSize === "number" ? parsed.fileSize : 0;
        if (fileName.trim() === "" || !Number.isInteger(fileSize) || fileSize <= 0) {
          return Response.json(
            {
              code: "cap_invalid_input",
              message: "fileName and positive integer fileSize are required.",
            },
            { status: 400 },
          );
        }
        const id =
          options.mediaUpload?.uploadId ??
          (mediaUploads.size === 0 ? MEDIA_UPLOAD_INIT_FIXTURE.id : randomUUID());
        const partSize = options.mediaUpload?.partSize ?? MEDIA_UPLOAD_INIT_FIXTURE.partSize;
        const partCount = Math.ceil(fileSize / partSize);
        const fileType =
          typeof parsed.fileType === "string" && parsed.fileType.trim() !== ""
            ? parsed.fileType
            : "application/octet-stream";
        const expiresAt =
          options.mediaUpload?.expiresAt ?? new Date(Date.now() + 60 * 60 * 1000).toISOString();
        const override =
          options.mediaUpload !== undefined && "initResponseOverride" in options.mediaUpload
            ? options.mediaUpload.initResponseOverride
            : undefined;
        const sessionId =
          override !== undefined &&
          typeof override === "object" &&
          override !== null &&
          typeof (override as { id?: unknown }).id === "string"
            ? (override as { id: string }).id
            : id;
        const session: FakeMediaUploadSession = {
          id: sessionId,
          status: "pending",
          fileName,
          fileType,
          fileSize,
          partSize,
          partCount,
          expiresAt,
          ...(typeof parsed.title === "string" && { title: parsed.title }),
          ...(Array.isArray(parsed.collections) && {
            collections: parsed.collections.map(String),
          }),
          parts: new Map(),
        };
        mediaUploads.set(session.id, session);
        if (override !== undefined) {
          return Response.json(override);
        }
        return Response.json({
          id: session.id,
          status: "pending",
          fileName: session.fileName,
          fileType: session.fileType,
          fileSize: session.fileSize,
          partSize: session.partSize,
          partCount: session.partCount,
          expiresAt: session.expiresAt,
        });
      }

      if (request.method === "PUT" && url.pathname === "/object/media/upload/part") {
        const id = url.searchParams.get("id");
        const partNumberRaw = url.searchParams.get("partNumber");
        const partNumber = partNumberRaw !== null ? Number(partNumberRaw) : Number.NaN;
        if (id === null || id === "" || !Number.isInteger(partNumber) || partNumber < 1) {
          return Response.json(
            { code: "cap_invalid_input", message: "Missing or invalid id or partNumber." },
            { status: 400 },
          );
        }
        if (!isBinary) {
          return Response.json(
            {
              code: "cap_invalid_input",
              message: "Expected Content-Type: application/octet-stream.",
            },
            { status: 400 },
          );
        }
        const simulatedFailure = await matchMediaFailRule(partNumber);
        if (simulatedFailure !== undefined) {
          return simulatedFailure;
        }
        const session = mediaUploads.get(id);
        if (session === undefined || session.status !== "pending") {
          return Response.json(
            { code: "cap_not_found", message: `Pending media upload ${id} not found.` },
            { status: 404 },
          );
        }
        if (partNumber > session.partCount) {
          return Response.json(
            {
              code: "cap_invalid_input",
              message: `partNumber ${partNumber} exceeds partCount ${session.partCount}.`,
            },
            { status: 400 },
          );
        }
        const bytes = binaryBody ?? new Uint8Array();
        const expectedSize = Math.min(
          session.partSize,
          session.fileSize - (partNumber - 1) * session.partSize,
        );
        if (bytes.byteLength !== expectedSize) {
          return Response.json(
            {
              code: "cap_invalid_input",
              message: `Part ${partNumber} expected ${expectedSize} bytes, received ${bytes.byteLength}.`,
            },
            { status: 400 },
          );
        }
        session.parts.set(partNumber, bytes);
        if (options.mediaUpload !== undefined && "partResponseOverride" in options.mediaUpload) {
          return Response.json(options.mediaUpload.partResponseOverride);
        }
        return Response.json({ number: partNumber, size: bytes.byteLength });
      }

      if (request.method === "POST" && url.pathname === "/object/media/upload/complete") {
        const parsed = parseJsonObject(body);
        if (parsed === undefined) {
          return Response.json(
            { code: "cap_invalid_input", message: "Invalid JSON body." },
            { status: 400 },
          );
        }
        const id = typeof parsed.id === "string" ? parsed.id : "";
        if (id === "") {
          return Response.json(
            { code: "cap_invalid_input", message: "Missing required field: id." },
            { status: 400 },
          );
        }
        const simulatedFailure = await matchMediaFailRule("complete");
        if (simulatedFailure !== undefined) {
          return simulatedFailure;
        }
        const session = mediaUploads.get(id);
        if (session === undefined || session.status !== "pending") {
          return Response.json(
            { code: "cap_not_found", message: `Pending media upload ${id} not found.` },
            { status: 404 },
          );
        }
        const chunks: Uint8Array[] = [];
        let totalLength = 0;
        for (let part = 1; part <= session.partCount; part++) {
          const chunk = session.parts.get(part);
          if (chunk === undefined) {
            return Response.json(
              { code: "cap_invalid_input", message: `Missing uploaded part ${part}.` },
              { status: 400 },
            );
          }
          chunks.push(chunk);
          totalLength += chunk.byteLength;
        }
        const assembled = new Uint8Array(totalLength);
        let offset = 0;
        for (const chunk of chunks) {
          assembled.set(chunk, offset);
          offset += chunk.byteLength;
        }
        session.assembledBytes = assembled;
        session.status = "completed";
        if (options.mediaUpload !== undefined && "completedObject" in options.mediaUpload) {
          return Response.json(options.mediaUpload.completedObject);
        }
        return Response.json({
          ...MEDIA_OBJECT_FIXTURE,
          id: session.id,
          collections: session.collections ?? [],
          properties: {
            ...MEDIA_OBJECT_FIXTURE.properties,
            title: { type: "title", title: { value: session.title ?? session.fileName } },
            media_MIMEType: { type: "text", text: { value: session.fileType } },
            media_fileSize: { type: "number", number: { value: session.fileSize } },
          },
          files: [
            {
              url: "https://example.com/signed-download-url",
              fileType: session.fileType,
              expirationDate: "2026-07-08T20:30:00.000Z",
            },
          ],
        });
      }

      if (request.method === "POST" && url.pathname === "/object/media/upload/abort") {
        const parsed = parseJsonObject(body);
        if (parsed === undefined) {
          return Response.json(
            { code: "cap_invalid_input", message: "Invalid JSON body." },
            { status: 400 },
          );
        }
        const id = typeof parsed.id === "string" ? parsed.id : "";
        if (id === "") {
          return Response.json(
            { code: "cap_invalid_input", message: "Missing required field: id." },
            { status: 400 },
          );
        }
        const simulatedFailure = await matchMediaFailRule("abort");
        if (simulatedFailure !== undefined) {
          return simulatedFailure;
        }
        const session = mediaUploads.get(id);
        if (session !== undefined) {
          if (session.status !== "pending") {
            return Response.json(
              { code: "cap_not_found", message: `Pending media upload ${id} not found.` },
              { status: 404 },
            );
          }
          session.status = "aborted";
        } else if (options.mediaUpload?.requireExistingSessionForAbort === true) {
          return Response.json(
            { code: "cap_not_found", message: `Pending media upload ${id} not found.` },
            { status: 404 },
          );
        }
        return new Response("", { status: 200 });
      }

      if (request.method === "GET" && url.pathname === "/object/markdown") {
        const id = url.searchParams.get("id");
        if (id === null || id === "") {
          return Response.json(
            { code: "cap_invalid_input", message: "Missing required query parameter: id." },
            { status: 400 },
          );
        }
        return Response.json(objectMarkdown);
      }

      if (request.method === "POST" && url.pathname === "/object/markdown") {
        return Response.json(createdObjectMarkdown);
      }

      if (request.method === "PATCH" && url.pathname === "/object/markdown") {
        return Response.json(updatedObjectMarkdown);
      }

      if (request.method === "POST" && url.pathname === "/blocks/append") {
        return Response.json(appendedBlocksObject);
      }

      if (request.method === "POST" && url.pathname === "/blocks/daily-note/append") {
        return new Response("", { status: 200 });
      }

      if (request.method === "PATCH" && url.pathname === "/blocks/block") {
        return Response.json(updatedBlockObject);
      }

      if (request.method === "DELETE" && url.pathname === "/block") {
        const objectId = url.searchParams.get("objectId");
        const blockId = url.searchParams.get("blockId");
        if (objectId === null || objectId === "" || blockId === null || blockId === "") {
          return Response.json(
            {
              code: "cap_invalid_input",
              message: "Missing required query parameters: objectId and blockId.",
            },
            { status: 400 },
          );
        }
        return Response.json(deletedBlockObject);
      }

      if (request.method === "POST" && url.pathname === "/objects/search") {
        return Response.json(searchResults);
      }

      if (
        request.method === "GET" &&
        (url.pathname === "/objects/structure" ||
          url.pathname === "/objects/tag" ||
          url.pathname === "/objects/collection" ||
          url.pathname === "/objects/time")
      ) {
        const cursor = url.searchParams.get("cursor");
        if (
          options.rateLimitOn !== undefined &&
          options.rateLimitOn.cursor === cursor &&
          (options.rateLimitOn.pathname === undefined ||
            options.rateLimitOn.pathname === url.pathname)
        ) {
          const reset = options.rateLimitOn.resetSeconds ?? 17;
          const limit = options.rateLimitOn.limit ?? 30;
          return Response.json(
            { code: "cap_rate_limit_exceeded", message: "Rate limit exceeded for object listing." },
            {
              status: 429,
              headers: {
                RateLimit: `limit=${limit}, remaining=0, reset=${reset}`,
              },
            },
          );
        }

        const page = selectObjectListPage(objectListPages, cursor);
        if (page === undefined) {
          return Response.json(
            { code: "cap_invalid_input", message: `Unknown cursor ${String(cursor)}` },
            { status: 400 },
          );
        }
        return Response.json(page);
      }

      return Response.json(
        { code: "cap_not_found", message: `Unknown route ${request.method} ${url.pathname}` },
        { status: 404 },
      );
    },
  });

  let baseUrl = server.url.toString();
  while (baseUrl.endsWith("/")) {
    baseUrl = baseUrl.slice(0, -1);
  }

  return {
    url: baseUrl,
    validToken,
    requests,
    mediaUploads,
    stop() {
      server.stop(true);
    },
  };
}

function selectObjectListPage(
  pages: readonly z.output<typeof listObjectsResponseSchema>[],
  cursor: string | null,
): z.output<typeof listObjectsResponseSchema> | undefined {
  if (cursor === null) {
    return pages[0];
  }
  for (let index = 0; index < pages.length - 1; index++) {
    if (pages[index]?.nextCursor === cursor) {
      return pages[index + 1];
    }
  }
  // Support default fixture cursors even when a custom page slice is passed.
  if (cursor === CURSOR_PAGE_2) return pages[1];
  if (cursor === CURSOR_PAGE_3) return pages[2];
  return undefined;
}
