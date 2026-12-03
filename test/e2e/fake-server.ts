import type { listObjectsResponseSchema, searchObjectsResponseSchema } from "@capacities/api";
import type { z } from "zod";
import {
  APPENDED_BLOCKS_OBJECT_FIXTURE,
  CREATED_OBJECT_FIXTURE,
  CREATED_OBJECT_MARKDOWN_FIXTURE,
  DELETED_BLOCK_OBJECT_FIXTURE,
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
  readonly body: string;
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
  readonly handler?: (request: Request, url: URL) => Response | Promise<Response> | undefined;
}

export interface FakeCapacitiesServer {
  readonly url: string;
  readonly validToken: string;
  readonly requests: readonly RecordedRequest[];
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

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const body =
        request.method === "GET" || request.method === "HEAD" ? "" : await request.text();
      requests.push({
        method: request.method,
        pathname: url.pathname,
        search: url.search,
        authorization: request.headers.get("authorization"),
        apiVersion: request.headers.get("x-capacities-api-version"),
        userAgent: request.headers.get("user-agent"),
        body,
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
