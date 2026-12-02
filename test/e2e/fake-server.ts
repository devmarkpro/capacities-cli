import {
  CREATED_OBJECT_FIXTURE,
  OBJECT_FIXTURE,
  SPACE_FIXTURE,
  SPACE_STRUCTURES_FIXTURE,
  UPDATED_OBJECT_FIXTURE,
  URL_OBJECT_FIXTURE,
} from "../fixtures/api";

export interface RecordedRequest {
  readonly method: string;
  readonly pathname: string;
  readonly search: string;
  readonly authorization: string | null;
  readonly apiVersion: string | null;
  readonly userAgent: string | null;
  readonly body: string;
}

export interface FakeCapacitiesServerOptions {
  readonly validToken?: string;
  readonly space?: unknown;
  readonly structures?: unknown;
  readonly object?: unknown;
  readonly createdObject?: unknown;
  readonly updatedObject?: unknown;
  readonly urlObject?: unknown;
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

      return Response.json(
        { code: "cap_not_found", message: `Unknown route ${request.method} ${url.pathname}` },
        { status: 404 },
      );
    },
  });

  return {
    url: server.url.toString().replace(/\/+$/, ""),
    validToken,
    requests,
    stop() {
      server.stop(true);
    },
  };
}
