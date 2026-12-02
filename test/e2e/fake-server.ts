import { SPACE_FIXTURE, SPACE_STRUCTURES_FIXTURE } from "../fixtures/api";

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
