import { afterEach, describe, expect, test } from "bun:test";
import { PUBLIC_API_VERSION } from "@capacities/api";
import { DryRunInterrupt } from "../core/dry-run";
import { CliError, type ErrorCode } from "../core/errors";
import { ExitCode } from "../core/exit-codes";
import type { Warning } from "../core/output";
import {
  buildUserAgent,
  CapacitiesHttpClient,
  resolveApiBaseUrl,
  validateApiBaseUrl,
} from "./client";
import { parseRateLimitHeaders } from "./errors";
import { API_ROUTES } from "./routes";

const activeServers: Array<ReturnType<typeof Bun.serve>> = [];

function startServer(handler: (request: Request) => Response | Promise<Response>) {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: handler,
  });
  activeServers.push(server);
  return server;
}

afterEach(() => {
  while (activeServers.length > 0) {
    activeServers.pop()?.stop(true);
  }
});

async function captureError(action: () => unknown): Promise<CliError> {
  try {
    await action();
  } catch (error) {
    if (error instanceof CliError) return error;
    throw error;
  }
  throw new Error("expected a CliError");
}

describe("HTTPS guard for CAPACITIES_API_URL", () => {
  test("allows default HTTPS URL, custom HTTPS URL, localhost, 127.0.0.1 and IPv6 loopback", () => {
    expect(resolveApiBaseUrl({})).toBe("https://api.capacities.io");
    expect(validateApiBaseUrl("https://example.com/api/")).toBe("https://example.com/api");
    expect(validateApiBaseUrl("http://localhost:8080/")).toBe("http://localhost:8080");
    expect(validateApiBaseUrl("http://127.0.0.1:9999")).toBe("http://127.0.0.1:9999");
    expect(validateApiBaseUrl("http://[::1]:9999/")).toBe("http://[::1]:9999");
  });

  test("rejects non-HTTPS remote URLs with insecure_api_url (exit code 2)", async () => {
    const error = await captureError(() => validateApiBaseUrl("http://api.capacities.io"));

    expect(error.code).toBe("insecure_api_url");
    expect(error.exitCode).toBe(ExitCode.Usage);
  });

  test("rejects malformed URLs with insecure_api_url", async () => {
    const error = await captureError(() => validateApiBaseUrl("not-a-url"));

    expect(error.code).toBe("insecure_api_url");
    expect(error.exitCode).toBe(ExitCode.Usage);
  });
});

describe("CapacitiesHttpClient transport", () => {
  test("sends Authorization, User-Agent and X-Capacities-Api-Version headers", async () => {
    let seenHeaders: Headers | undefined;
    const server = startServer((request) => {
      seenHeaders = request.headers;
      return Response.json({
        id: "ac7abb59-b1fd-4102-b549-78e5443610ac",
        title: "Personal",
      });
    });

    const client = new CapacitiesHttpClient({
      token: "cap-api-testtoken",
      version: "0.2.0",
      timeoutMs: 5000,
      baseUrl: server.url.toString(),
      fetch,
    });

    const result = await client.callRoute(API_ROUTES.spaceGet);

    expect(result).toEqual({
      id: "ac7abb59-b1fd-4102-b549-78e5443610ac",
      title: "Personal",
    });
    expect(seenHeaders?.get("authorization")).toBe("Bearer cap-api-testtoken");
    expect(seenHeaders?.get("user-agent")).toBe(buildUserAgent("0.2.0"));
    expect(seenHeaders?.get("x-capacities-api-version")).toBe(PUBLIC_API_VERSION);
  });

  test("aborts with timeout (exit code 7, retryable) when the server does not answer in time", async () => {
    const server = startServer(async () => {
      await Bun.sleep(400);
      return Response.json({ ok: true });
    });

    const client = new CapacitiesHttpClient({
      token: "cap-api-test",
      version: "0.1.0",
      timeoutMs: 50,
      baseUrl: server.url.toString(),
      fetch,
    });

    const error = await captureError(() => client.request("GET", "/space"));

    expect(error.code).toBe("timeout");
    expect(error.exitCode).toBe(ExitCode.Network);
    expect(error.retryable).toBeTrue();
  });

  test("maps connection failures to network_error (exit code 7, retryable)", async () => {
    const client = new CapacitiesHttpClient({
      token: "cap-api-test",
      version: "0.1.0",
      timeoutMs: 2000,
      baseUrl: "http://127.0.0.1:1",
      fetch: async () => {
        throw new Error("Unable to connect");
      },
    });

    const error = await captureError(() => client.request("GET", "/space"));

    expect(error.code).toBe("network_error");
    expect(error.exitCode).toBe(ExitCode.Network);
    expect(error.retryable).toBeTrue();
  });

  test("aborts with timeout (exit code 7, retryable) when the response body stalls after headers", async () => {
    const server = startServer(
      () =>
        new Response(
          new ReadableStream({
            async start(controller) {
              controller.enqueue(new TextEncoder().encode('{"partial":'));
              await Bun.sleep(400);
              controller.close();
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );

    const client = new CapacitiesHttpClient({
      token: "cap-api-test",
      version: "0.1.0",
      timeoutMs: 60,
      baseUrl: server.url.toString(),
      fetch,
    });

    const error = await captureError(() => client.request("GET", "/space"));

    expect(error.code).toBe("timeout");
    expect(error.exitCode).toBe(ExitCode.Network);
    expect(error.retryable).toBeTrue();
  });

  test("maps mid-body read failures to network_error (exit code 7, retryable)", async () => {
    const client = new CapacitiesHttpClient({
      token: "cap-api-test",
      version: "0.1.0",
      timeoutMs: 2000,
      baseUrl: "https://api.capacities.io",
      fetch: async () =>
        ({
          ok: true,
          status: 200,
          statusText: "OK",
          headers: new Headers(),
          text: async () => {
            throw new Error("Connection reset mid-stream");
          },
        }) as unknown as Response,
    });

    const error = await captureError(() => client.request("GET", "/space"));

    expect(error.code).toBe("network_error");
    expect(error.exitCode).toBe(ExitCode.Network);
    expect(error.retryable).toBeTrue();
  });

  test("intercepts all requests in dry-run mode without requiring a token or calling fetch", async () => {
    let calls = 0;
    const client = new CapacitiesHttpClient({
      version: "0.1.0",
      timeoutMs: 2000,
      baseUrl: "https://api.capacities.io",
      dryRun: true,
      fetch: async () => {
        calls += 1;
        return Response.json({ ok: true });
      },
    });

    let caughtGet: unknown;
    try {
      await client.callRoute(API_ROUTES.spaceGet);
    } catch (error) {
      caughtGet = error;
    }
    expect(caughtGet).toBeInstanceOf(DryRunInterrupt);
    expect(calls).toBe(0);

    let caughtPost: unknown;
    try {
      await client.request("POST", "/object", { body: { title: "Hello" } });
    } catch (error) {
      caughtPost = error;
    }

    expect(calls).toBe(0);
    expect(caughtPost).toBeInstanceOf(DryRunInterrupt);
    const interrupt = caughtPost as DryRunInterrupt;
    expect(interrupt.request.method).toBe("POST");
    expect(interrupt.request.url).toBe("https://api.capacities.io/object");
    expect(interrupt.request.body).toEqual({ title: "Hello" });
    expect(interrupt.request.headers.Authorization).toBe("Bearer ***");
  });

  test("sends binaryBody with application/octet-stream, query params, and standard headers", async () => {
    let seenHeaders: Headers | undefined;
    let seenUrl: URL | undefined;
    let seenBytes: Uint8Array | undefined;
    const payload = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);

    const server = startServer(async (request) => {
      seenHeaders = request.headers;
      seenUrl = new URL(request.url);
      seenBytes = new Uint8Array(await request.arrayBuffer());
      return Response.json({ number: 1, size: seenBytes.byteLength });
    });

    const client = new CapacitiesHttpClient({
      token: "cap-api-testtoken",
      version: "0.2.0",
      timeoutMs: 5000,
      baseUrl: server.url.toString(),
      fetch,
    });

    const result = await client.request("PUT", "/object/media/upload/part", {
      query: { id: "7d2e7f8a-4c3b-4e1d-9f0a-123456789abc", partNumber: 1 },
      binaryBody: payload,
    });

    expect(result).toEqual({ number: 1, size: 7 });
    expect(seenUrl?.pathname).toBe("/object/media/upload/part");
    expect(seenUrl?.searchParams.get("id")).toBe("7d2e7f8a-4c3b-4e1d-9f0a-123456789abc");
    expect(seenUrl?.searchParams.get("partNumber")).toBe("1");
    expect(seenHeaders?.get("content-type")).toBe("application/octet-stream");
    expect(seenHeaders?.get("authorization")).toBe("Bearer cap-api-testtoken");
    expect(seenHeaders?.get("user-agent")).toBe(buildUserAgent("0.2.0"));
    expect(seenHeaders?.get("x-capacities-api-version")).toBe(PUBLIC_API_VERSION);
    expect(seenBytes).toEqual(payload);
  });

  test("intercepts binaryBody requests in dry-run mode with safe metadata summary", async () => {
    let calls = 0;
    const payload = new Uint8Array([10, 20, 30, 40, 50]);
    const client = new CapacitiesHttpClient({
      version: "0.2.0",
      timeoutMs: 2000,
      baseUrl: "https://api.capacities.io",
      dryRun: true,
      fetch: async () => {
        calls += 1;
        return Response.json({ number: 1, size: 5 });
      },
    });

    let caught: unknown;
    try {
      await client.request("PUT", "/object/media/upload/part", {
        query: { id: "7d2e7f8a-4c3b-4e1d-9f0a-123456789abc", partNumber: 2 },
        binaryBody: payload,
      });
    } catch (error) {
      caught = error;
    }

    expect(calls).toBe(0);
    expect(caught).toBeInstanceOf(DryRunInterrupt);
    const interrupt = caught as DryRunInterrupt;
    expect(interrupt.request.method).toBe("PUT");
    expect(interrupt.request.url).toBe(
      "https://api.capacities.io/object/media/upload/part?id=7d2e7f8a-4c3b-4e1d-9f0a-123456789abc&partNumber=2",
    );
    expect(interrupt.request.query).toEqual({
      id: "7d2e7f8a-4c3b-4e1d-9f0a-123456789abc",
      partNumber: "2",
    });
    expect(interrupt.request.headers["Content-Type"]).toBe("application/octet-stream");
    expect(interrupt.request.headers.Authorization).toBe("Bearer ***");
    expect(interrupt.request.body).toEqual({
      contentType: "application/octet-stream",
      byteLength: 5,
    });
  });

  test("rejects passing both JSON body and binaryBody before sending a request", async () => {
    let calls = 0;
    const client = new CapacitiesHttpClient({
      token: "cap-api-test",
      version: "0.1.0",
      timeoutMs: 2000,
      baseUrl: "https://api.capacities.io",
      fetch: async () => {
        calls += 1;
        return Response.json({});
      },
    });

    const error = await captureError(() =>
      client.request("PUT", "/object/media/upload/part", {
        body: { a: 1 },
        binaryBody: new Uint8Array([1, 2]),
      }),
    );

    expect(calls).toBe(0);
    expect(error.code).toBe("internal_error");
    expect(error.exitCode).toBe(ExitCode.General);
  });

  test("maps HTTP 429 and timeout errors on binaryBody requests without retrying", async () => {
    let requestCount = 0;
    const rateLimitServer = startServer(() => {
      requestCount += 1;
      return Response.json(
        { code: "cap_rate_limit_exceeded", message: "Part rate limit reached" },
        { status: 429, headers: { RateLimit: "limit=120, remaining=0, reset=19" } },
      );
    });

    const client = new CapacitiesHttpClient({
      token: "cap-api-test",
      version: "0.1.0",
      timeoutMs: 2000,
      baseUrl: rateLimitServer.url.toString(),
      fetch,
    });

    const rateError = await captureError(() =>
      client.request("PUT", "/object/media/upload/part", {
        query: { id: "7d2e7f8a-4c3b-4e1d-9f0a-123456789abc", partNumber: 1 },
        binaryBody: new Uint8Array([1, 2, 3]),
      }),
    );

    expect(requestCount).toBe(1);
    expect(rateError.code).toBe("rate_limited");
    expect(rateError.exitCode).toBe(ExitCode.RateLimited);
    expect(rateError.retryable).toBeTrue();
    expect(rateError.details?.retryAfterSeconds).toBe(19);

    let timeoutFetchAttempts = 0;
    const timeoutFetch: NonNullable<
      ConstructorParameters<typeof CapacitiesHttpClient>[0]["fetch"]
    > = (_input, init) => {
      timeoutFetchAttempts += 1;
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          reject(signal.reason);
          return;
        }
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    };

    const timeoutClient = new CapacitiesHttpClient({
      token: "cap-api-test",
      version: "0.1.0",
      timeoutMs: 50,
      baseUrl: "https://api.capacities.io",
      fetch: timeoutFetch,
    });

    const timeoutError = await captureError(() =>
      timeoutClient.request("PUT", "/object/media/upload/part", {
        query: { id: "7d2e7f8a-4c3b-4e1d-9f0a-123456789abc", partNumber: 1 },
        binaryBody: new Uint8Array([1, 2, 3]),
      }),
    );

    expect(timeoutFetchAttempts).toBe(1);
    expect(timeoutError.code).toBe("timeout");
    expect(timeoutError.exitCode).toBe(ExitCode.Network);
    expect(timeoutError.retryable).toBeTrue();

    let redirectedTargetHits = 0;
    const redirectTarget = startServer(() => {
      redirectedTargetHits += 1;
      return Response.json({ number: 1, size: 3 });
    });
    const redirectOrigin = startServer(
      () =>
        new Response(null, {
          status: 307,
          headers: { Location: `${redirectTarget.url.toString()}redirected` },
        }),
    );
    const redirectClient = new CapacitiesHttpClient({
      token: "cap-api-test",
      version: "0.1.0",
      timeoutMs: 2000,
      baseUrl: redirectOrigin.url.toString(),
      fetch,
    });
    const redirectError = await captureError(() =>
      redirectClient.request("PUT", "/object/media/upload/part", {
        query: { id: "7d2e7f8a-4c3b-4e1d-9f0a-123456789abc", partNumber: 1 },
        binaryBody: new Uint8Array([1, 2, 3]),
      }),
    );
    expect(redirectedTargetHits).toBe(0);
    expect(redirectError.code).toBe("network_error");
    expect(redirectError.exitCode).toBe(ExitCode.Network);
  });
});

describe("API error mapping and rate-limit parsing", () => {
  const mappingCases: Array<[number, string, ErrorCode, ExitCode, boolean]> = [
    [401, "cap_not_authenticated", "not_authenticated", ExitCode.Auth, false],
    [403, "cap_scope_insufficient", "scope_insufficient", ExitCode.Auth, false],
    [404, "cap_not_found", "not_found", ExitCode.NotFound, false],
    [400, "cap_invalid_input", "invalid_input", ExitCode.Usage, false],
    [429, "cap_rate_limit_exceeded", "rate_limited", ExitCode.RateLimited, true],
    [402, "cap_object_creation_quota_reached", "quota_reached", ExitCode.QuotaReached, false],
    [500, "cap_server_error", "server_error", ExitCode.Server, true],
    [503, "cap_service_unavailable", "server_error", ExitCode.Server, true],
    [502, "some_unknown_5xx_code", "server_error", ExitCode.Server, true],
    [418, "some_unknown_4xx_code", "api_error", ExitCode.General, false],
  ];

  test.each(mappingCases)(
    "HTTP %d (%s) maps to %s (exit %d, retryable=%p)",
    async (status, apiCode, expectedCode, expectedExitCode, expectedRetryable) => {
      const server = startServer(() =>
        Response.json(
          {
            code: apiCode,
            message: `Error ${apiCode}`,
            ...(apiCode === "cap_scope_insufficient"
              ? { details: { missingScopes: ["objects:write"] } }
              : {}),
          },
          { status },
        ),
      );

      const client = new CapacitiesHttpClient({
        token: "cap-api-test",
        version: "0.1.0",
        timeoutMs: 2000,
        baseUrl: server.url.toString(),
        fetch,
      });

      const error = await captureError(() => client.request("GET", "/space"));

      expect(error.code).toBe(expectedCode);
      expect(error.exitCode).toBe(expectedExitCode);
      expect(error.retryable).toBe(expectedRetryable);
      expect(error.details?.status).toBe(status);
      expect(error.details?.apiCode).toBe(apiCode);
      if (apiCode === "cap_scope_insufficient") {
        expect(error.details?.missingScopes).toEqual(["objects:write"]);
      }
    },
  );

  test("HTTP 429 reports RateLimit reset in details.retryAfterSeconds and sends request only once", async () => {
    let requestCount = 0;
    const server = startServer(() => {
      requestCount += 1;
      return Response.json(
        { code: "cap_rate_limit_exceeded", message: "Too many requests" },
        {
          status: 429,
          headers: { RateLimit: "limit=10, remaining=0, reset=42" },
        },
      );
    });

    const client = new CapacitiesHttpClient({
      token: "cap-api-test",
      version: "0.1.0",
      timeoutMs: 2000,
      baseUrl: server.url.toString(),
      fetch,
    });

    const error = await captureError(() => client.request("GET", "/space"));

    expect(requestCount).toBe(1);
    expect(error.code).toBe("rate_limited");
    expect(error.exitCode).toBe(ExitCode.RateLimited);
    expect(error.retryable).toBeTrue();
    expect(error.details?.retryAfterSeconds).toBe(42);
  });

  test("parseRateLimitHeaders falls back to Retry-After seconds and HTTP-date", () => {
    const secondsHeaders = new Headers({ "Retry-After": "15" });
    expect(parseRateLimitHeaders(secondsHeaders)).toEqual({ reset: 15 });

    const now = Date.UTC(2026, 0, 1, 12, 0, 0);
    const future = new Date(now + 25_000).toUTCString();
    const dateHeaders = new Headers({ "Retry-After": future });
    expect(parseRateLimitHeaders(dateHeaders, now)).toEqual({ reset: 25 });
  });
});

describe("route validation and schema mismatch warnings", () => {
  test("validates GET /space and GET /space/structures with SDK schemas", async () => {
    const server = startServer((request) => {
      const url = new URL(request.url);
      if (url.pathname === "/space") {
        return Response.json({
          id: "ac7abb59-b1fd-4102-b549-78e5443610ac",
          title: "My Space",
          icon: { type: "emoji", val: "🚀" },
        });
      }
      if (url.pathname === "/space/structures") {
        return Response.json({
          structures: [
            {
              id: "RootPage",
              title: "Page",
              pluralName: "Pages",
              propertyDefinitions: [{ id: "title", name: "Title", type: "title", writable: true }],
              labelColor: "blue",
              collections: [{ id: "f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01", title: "Pinned" }],
            },
          ],
        });
      }
      return new Response("Not found", { status: 404 });
    });

    const warnings: Warning[] = [];
    const client = new CapacitiesHttpClient({
      token: "cap-api-test",
      version: "0.1.0",
      timeoutMs: 2000,
      baseUrl: server.url.toString(),
      fetch,
      onWarning: (warning) => warnings.push(warning),
    });

    const space = await client.callRoute(API_ROUTES.spaceGet);
    const structures = await client.callRoute(API_ROUTES.spaceStructures);

    expect(warnings).toEqual([]);
    expect(space.title).toBe("My Space");
    expect(structures.structures).toHaveLength(1);
    expect(structures.structures[0]?.title).toBe("Page");
  });

  test("warns with response_schema_mismatch and returns raw data when response does not match schema", async () => {
    const rawPayload = {
      id: "not-a-uuid",
      title: "Future Space",
      unexpectedExtraField: { nested: true },
    };
    const server = startServer(() => Response.json(rawPayload));

    const warnings: Warning[] = [];
    const client = new CapacitiesHttpClient({
      token: "cap-api-test",
      version: "0.1.0",
      timeoutMs: 2000,
      baseUrl: server.url.toString(),
      fetch,
      onWarning: (warning) => warnings.push(warning),
    });

    const space = await client.callRoute(API_ROUTES.spaceGet);

    expect(space).toEqual(rawPayload as unknown as typeof space);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.code).toBe("response_schema_mismatch");
  });

  test("serializes nested query parameters with bracket notation and repeated arrays matching @capacities/api", async () => {
    let seenUrl: URL | undefined;
    const server = startServer((request) => {
      seenUrl = new URL(request.url);
      return Response.json({
        results: [
          {
            id: "7d2e7f8a-4c3b-4e1d-9f0a-123456789abc",
            structureId: "RootPage",
            title: "Project Alpha",
          },
        ],
        nextCursor: null,
        hasMore: false,
      });
    });

    const client = new CapacitiesHttpClient({
      token: "cap-api-test",
      version: "0.1.0",
      timeoutMs: 2000,
      baseUrl: server.url.toString(),
      fetch,
    });

    const page = await client.callRoute(API_ROUTES.objectsByTime, {
      query: {
        mode: "createdAt",
        range: {
          from: "2026-01-01T00:00:00.000Z",
          to: "2026-02-01T00:00:00.000Z",
        },
        structureId: ["RootPage", "9b4f9030-9f5c-4140-8b2f-7102c88e734e"],
        pageSize: 50,
        cursor: undefined,
      },
    });

    expect(page.results).toHaveLength(1);
    expect(seenUrl?.pathname).toBe("/objects/time");
    expect(seenUrl?.searchParams.get("mode")).toBe("createdAt");
    expect(seenUrl?.searchParams.get("range[from]")).toBe("2026-01-01T00:00:00.000Z");
    expect(seenUrl?.searchParams.get("range[to]")).toBe("2026-02-01T00:00:00.000Z");
    expect(seenUrl?.searchParams.getAll("structureId")).toEqual([
      "RootPage",
      "9b4f9030-9f5c-4140-8b2f-7102c88e734e",
    ]);
    expect(seenUrl?.searchParams.get("pageSize")).toBe("50");
    expect(seenUrl?.searchParams.has("cursor")).toBeFalse();
  });

  test("rejects an empty 200 response for a typed route with api_error", async () => {
    const server = startServer(() => new Response("", { status: 200 }));
    const client = new CapacitiesHttpClient({
      token: "cap-api-test",
      version: "0.1.0",
      timeoutMs: 2000,
      baseUrl: server.url.toString(),
      fetch,
    });

    const error = await captureError(() => client.callRoute(API_ROUTES.spaceGet));

    expect(error.code).toBe("api_error");
    expect(error.exitCode).toBe(ExitCode.General);
  });

  test("accepts empty 200 OK, 204 No Content, and non-empty 200 JSON on void routes without warnings", async () => {
    const responses = [
      () => new Response("", { status: 200 }),
      () => new Response(null, { status: 204 }),
      () => Response.json({ ok: true }),
    ];

    for (const makeResponse of responses) {
      const server = startServer(makeResponse);
      const warnings: Warning[] = [];
      const client = new CapacitiesHttpClient({
        token: "cap-api-test",
        version: "0.1.0",
        timeoutMs: 2000,
        baseUrl: server.url.toString(),
        fetch,
        onWarning: (warning) => warnings.push(warning),
      });

      const result = await client.callRoute(API_ROUTES.objectDelete, {
        query: { id: "7d2e7f8a-4c3b-4e1d-9f0a-123456789abc" },
      });

      expect(result).toBeUndefined();
      expect(warnings).toEqual([]);
    }
  });
});
