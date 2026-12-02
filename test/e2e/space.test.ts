import { afterEach, describe, expect, test } from "bun:test";
import { ExitCode } from "../../src/core/exit-codes";
import { SPACE_FIXTURE, SPACE_STRUCTURES_FIXTURE } from "../fixtures/api";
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

describe("space commands (subprocess e2e)", () => {
  test("space get returns space JSON matching the API fixture", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: ["space", "get", "--json"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual(SPACE_FIXTURE);
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.pathname).toBe("/space");
  });

  test("space get --pretty renders readable text without ANSI codes when piped", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: ["space", "get", "--pretty"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain(SPACE_FIXTURE.title);
    expect(result.stdout).toContain(SPACE_FIXTURE.id);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: verify no ANSI escape sequences
    expect(result.stdout).not.toMatch(/\u001b\[/);
  });

  test("space get --fields selects only requested fields and rejects unknown fields", async () => {
    const server = startServer();
    const ok = await runCliSubprocess({
      argv: ["space", "get", "--json", "--fields", "id,title"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(ok.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(ok.stdout)).toEqual({
      id: SPACE_FIXTURE.id,
      title: SPACE_FIXTURE.title,
    });

    const bad = await runCliSubprocess({
      argv: ["space", "get", "--fields", "nope"],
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
    expect(parsed.error.hint).toContain("title");
  });

  test("space structures returns full structures JSON", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: ["space", "structures", "--json"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual(SPACE_STRUCTURES_FIXTURE);
  });

  test("space structures --pretty lists each structure with id, title and property count", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: ["space", "structures", "--pretty"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("RootPage");
    expect(result.stdout).toContain("Page");
    expect(result.stdout).toContain("Book");
    expect(result.stdout).toContain("3");
    expect(result.stdout).toContain("4");
  });

  test("space structures --fields projects fields through the structures array", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: ["space", "structures", "--json", "--fields", "structures.id,structures.title"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(result.stdout)).toEqual({
      structures: [
        { id: "RootPage", title: "Page" },
        { id: "9b4f9030-9f5c-4140-8b2f-7102c88e734e", title: "Book" },
      ],
    });
  });

  test("invalid token produces structured not_authenticated error without leaking token", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: ["space", "get", "--json"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: "cap-api-invalid-secret-xyz",
      },
    });

    expect(result.exitCode).toBe(ExitCode.Auth);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain("invalid-secret-xyz");
    const parsed = JSON.parse(result.stderr);
    expect(parsed.error.code).toBe("not_authenticated");
    expect(parsed.error.exitCode).toBe(ExitCode.Auth);
    expect(parsed.error.retryable).toBeFalse();
  });

  test("space get returns raw JSON with response_schema_mismatch warning in JSON mode", async () => {
    const server = startServer({
      space: { id: "not-a-uuid", title: "Future Space", extraField: 42 },
    });
    const result = await runCliSubprocess({
      argv: ["space", "get", "--json"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(result.stderr).warning.code).toBe("response_schema_mismatch");
    expect(JSON.parse(result.stdout)).toEqual({
      id: "not-a-uuid",
      title: "Future Space",
      extraField: 42,
    });
  });

  test("space get returns null space JSON if server sends null (warns response_schema_mismatch)", async () => {
    const server = startServer({
      handler: (_req, url) => (url.pathname === "/space" ? Response.json(null) : undefined),
    });
    const result = await runCliSubprocess({
      argv: ["space", "get", "--pretty"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toContain("Warning:");
    expect(JSON.parse(result.stdout)).toBeNull();
  });

  test("schema mismatch in --pretty mode warns and falls back safely for null and nested malformed payloads", async () => {
    const malformedCases: Array<{ space: unknown; structures: unknown }> = [
      { space: { unexpected: true }, structures: { unexpected: true } },
      { space: null, structures: { structures: [null] } },
      { space: { id: "x", title: "y", icon: null }, structures: null },
    ];

    for (const payload of malformedCases) {
      const server = startServer({
        space: payload.space,
        structures: payload.structures,
      });

      const spaceResult = await runCliSubprocess({
        argv: ["space", "get", "--pretty"],
        env: {
          CAPACITIES_API_URL: server.url,
          CAPACITIES_API_TOKEN: server.validToken,
        },
      });
      expect(spaceResult.exitCode).toBe(ExitCode.Success);
      expect(spaceResult.stderr).toContain("Warning:");
      expect(JSON.parse(spaceResult.stdout)).toEqual(payload.space);

      const structuresResult = await runCliSubprocess({
        argv: ["space", "structures", "--pretty"],
        env: {
          CAPACITIES_API_URL: server.url,
          CAPACITIES_API_TOKEN: server.validToken,
        },
      });
      expect(structuresResult.exitCode).toBe(ExitCode.Success);
      expect(structuresResult.stderr).toContain("Warning:");
      expect(JSON.parse(structuresResult.stdout)).toEqual(payload.structures);
    }
  });
});
