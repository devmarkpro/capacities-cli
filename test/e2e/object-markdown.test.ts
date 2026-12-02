import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExitCode } from "../../src/core/exit-codes";
import {
  CREATED_OBJECT_MARKDOWN_FIXTURE,
  OBJECT_FIXTURE,
  OBJECT_MARKDOWN_FIXTURE,
  UPDATED_OBJECT_MARKDOWN_FIXTURE,
} from "../fixtures/api";
import { type FakeCapacitiesServer, startFakeCapacitiesServer } from "./fake-server";
import { type CliRunOptions, runCliSubprocess } from "./runner";

const servers: FakeCapacitiesServer[] = [];
const tempDirs: string[] = [];

function startServer(options?: Parameters<typeof startFakeCapacitiesServer>[0]) {
  const server = startFakeCapacitiesServer(options);
  servers.push(server);
  return server;
}

function createTempFile(filename: string, content: string): string {
  const dir = mkdtempSync(join(tmpdir(), "capacities-object-markdown-e2e-"));
  tempDirs.push(dir);
  const filePath = join(dir, filename);
  writeFileSync(filePath, content, "utf8");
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

describe("object markdown get (subprocess e2e)", () => {
  test("returns exact Markdown JSON matching the API fixture", async () => {
    const server = startServer();
    const result = await runCliSubprocess({
      argv: ["object", "markdown", "get", OBJECT_MARKDOWN_FIXTURE.id, "--json"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual(OBJECT_MARKDOWN_FIXTURE);
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.method).toBe("GET");
    expect(server.requests[0]?.pathname).toBe("/object/markdown");
    expect(server.requests[0]?.search).toBe(`?id=${OBJECT_MARKDOWN_FIXTURE.id}`);
  });

  test("renders raw sanitized Markdown in --pretty mode without headers or ANSI escapes", async () => {
    const dirtyServer = startServer({
      objectMarkdown: {
        ...OBJECT_MARKDOWN_FIXTURE,
        markdown: "---\ntitle: Clean\n---\n\n\u001b[31mAlert\u001b[0m\u001b]52;c;abc\u0007 text\n",
      },
    });
    const result = await runCliSubprocess({
      argv: ["object", "markdown", "get", OBJECT_MARKDOWN_FIXTURE.id, "--pretty"],
      env: {
        CAPACITIES_API_URL: dirtyServer.url,
        CAPACITIES_API_TOKEN: dirtyServer.validToken,
      },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe("---\ntitle: Clean\n---\n\nAlert text\n");
    expect(result.stdout).not.toContain("ID");
    expect(result.stdout).not.toContain("Structure");
    // biome-ignore lint/suspicious/noControlCharactersInRegex: verify no ANSI or control escape sequences
    expect(result.stdout).not.toMatch(/[\u001b\u0007]/);
  });

  test("supports --fields selection and rejects unknown fields before sending a request", async () => {
    const server = startServer();
    const ok = await runCliSubprocess({
      argv: ["object", "markdown", "get", OBJECT_MARKDOWN_FIXTURE.id, "--fields", "id,markdown"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });

    expect(ok.exitCode).toBe(ExitCode.Success);
    expect(ok.stderr).toBe("");
    expect(JSON.parse(ok.stdout)).toEqual({
      id: OBJECT_MARKDOWN_FIXTURE.id,
      markdown: OBJECT_MARKDOWN_FIXTURE.markdown,
    });
    expect(server.requests).toHaveLength(1);

    const bad = await runCliSubprocess({
      argv: ["object", "markdown", "get", OBJECT_MARKDOWN_FIXTURE.id, "--fields", "nope"],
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
    expect(parsed.error.hint).toContain("markdown");
    expect(server.requests).toHaveLength(1);
  });

  test("rejects traversal, control characters, and non-UUID IDs locally with zero requests", async () => {
    const server = startServer();
    for (const badId of [
      "../space",
      "abc/def",
      `${OBJECT_MARKDOWN_FIXTURE.id}\u200b`,
      "not-a-uuid",
    ]) {
      const result = await runCliSubprocess({
        argv: ["object", "markdown", "get", badId],
        env: {
          CAPACITIES_API_URL: server.url,
          CAPACITIES_API_TOKEN: server.validToken,
        },
      });

      expect(result.exitCode).toBe(ExitCode.Usage);
      expect(result.stdout).toBe("");
      expect(JSON.parse(result.stderr).error.code).toBe("invalid_input");
    }
    expect(server.requests).toHaveLength(0);
  });

  test("maps HTTP 404, 401 (with secret redaction), and 429 (without retries)", async () => {
    const notFoundServer = startServer({
      handler: (_req, url) =>
        url.pathname === "/object/markdown"
          ? Response.json({ code: "cap_not_found", message: "Object not found." }, { status: 404 })
          : undefined,
    });
    const notFound = await runCliSubprocess({
      argv: ["object", "markdown", "get", OBJECT_MARKDOWN_FIXTURE.id],
      env: {
        CAPACITIES_API_URL: notFoundServer.url,
        CAPACITIES_API_TOKEN: notFoundServer.validToken,
      },
    });
    expect(notFound.exitCode).toBe(ExitCode.NotFound);
    expect(notFound.stdout).toBe("");
    const notFoundErr = JSON.parse(notFound.stderr).error;
    expect(notFoundErr.code).toBe("not_found");
    expect(notFoundErr.details.apiCode).toBe("cap_not_found");
    expect(notFoundErr.details.status).toBe(404);

    const authServer = startServer();
    const unauthorized = await runCliSubprocess({
      argv: ["object", "markdown", "get", OBJECT_MARKDOWN_FIXTURE.id],
      env: {
        CAPACITIES_API_URL: authServer.url,
        CAPACITIES_API_TOKEN: "cap-api-secret-markdown-token",
      },
    });
    expect(unauthorized.exitCode).toBe(ExitCode.Auth);
    expect(unauthorized.stdout).toBe("");
    expect(unauthorized.stderr).not.toContain("secret-markdown-token");
    expect(JSON.parse(unauthorized.stderr).error.code).toBe("not_authenticated");

    const rateLimitServer = startServer({
      handler: (_req, url) =>
        url.pathname === "/object/markdown"
          ? Response.json(
              { code: "cap_rate_limit_exceeded", message: "Too many Markdown requests." },
              { status: 429, headers: { RateLimit: "limit=30, remaining=0, reset=42" } },
            )
          : undefined,
    });
    const rateLimited = await runCliSubprocess({
      argv: ["object", "markdown", "get", OBJECT_MARKDOWN_FIXTURE.id],
      env: {
        CAPACITIES_API_URL: rateLimitServer.url,
        CAPACITIES_API_TOKEN: rateLimitServer.validToken,
      },
    });
    expect(rateLimited.exitCode).toBe(ExitCode.RateLimited);
    expect(rateLimited.stdout).toBe("");
    expect(rateLimitServer.requests).toHaveLength(1);
    const rateErr = JSON.parse(rateLimited.stderr).error;
    expect(rateErr.code).toBe("rate_limited");
    expect(rateErr.retryable).toBeTrue();
    expect(rateErr.details.retryAfterSeconds).toBe(42);
  });

  test("handles response_schema_mismatch gracefully in --pretty mode without crashing", async () => {
    const rawUnexpected = { id: "not-a-uuid", unexpected: true };
    const server = startServer({ objectMarkdown: rawUnexpected });
    const result = await runCliSubprocess({
      argv: ["object", "markdown", "get", OBJECT_MARKDOWN_FIXTURE.id, "--pretty"],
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

describe("object markdown create (subprocess e2e)", () => {
  test("creates an object with --structure-id and literal --markdown (including leading '@')", async () => {
    const server = startServer();
    const literalMarkdown = "@literal heading\n\nBody text";
    const result = await runCliSubprocess({
      argv: [
        "object",
        "markdown",
        "create",
        "--structure-id",
        "RootPage",
        "--markdown",
        literalMarkdown,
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
      ...CREATED_OBJECT_MARKDOWN_FIXTURE,
    });
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.method).toBe("POST");
    expect(server.requests[0]?.pathname).toBe("/object/markdown");
    expect(JSON.parse(server.requests[0]?.body ?? "{}")).toEqual({
      structureId: "RootPage",
      markdown: literalMarkdown,
    });
  });

  test("creates an object from UTF-8 --file <path> and piped --file -", async () => {
    const server = startServer();
    const mdContent = "---\ntitle: File Note\n---\n\n# File Note\n";
    const mdPath = createTempFile("note.md", mdContent);

    const fromFile = await runCliSubprocess({
      argv: ["object", "markdown", "create", "--structure-id", "RootPage", "--file", mdPath],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(fromFile.exitCode).toBe(ExitCode.Success);
    expect(fromFile.stderr).toBe("");
    expect(JSON.parse(fromFile.stdout)).toEqual({
      changed: true,
      ...CREATED_OBJECT_MARKDOWN_FIXTURE,
    });
    expect(JSON.parse(server.requests[0]?.body ?? "{}")).toEqual({
      structureId: "RootPage",
      markdown: mdContent,
    });

    const stdinMarkdown = "# Stdin Note\n\nBody\n";
    const fromStdin = await runCliSubprocess({
      argv: ["object", "markdown", "create", "--structure-id", "RootPage", "--file", "-"],
      stdin: stdinMarkdown,
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(fromStdin.exitCode).toBe(ExitCode.Success);
    expect(fromStdin.stderr).toBe("");
    expect(JSON.parse(server.requests[1]?.body ?? "{}")).toEqual({
      structureId: "RootPage",
      markdown: stdinMarkdown,
    });
  });

  test("accepts --data as inline JSON, @file, and standard input (-) and supports --pretty and --fields", async () => {
    const server = startServer();
    const payload = { structureId: "RootPage", markdown: "# From Data\n" };
    const jsonFile = createTempFile("create-markdown.json", JSON.stringify(payload));

    const inlineRun = await runCliSubprocess({
      argv: [
        "object",
        "markdown",
        "create",
        "--data",
        JSON.stringify(payload),
        "--fields",
        "changed,id,structureId",
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(inlineRun.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(inlineRun.stdout)).toEqual({
      changed: true,
      id: CREATED_OBJECT_MARKDOWN_FIXTURE.id,
      structureId: CREATED_OBJECT_MARKDOWN_FIXTURE.structureId,
    });

    const atFileRun = await runCliSubprocess({
      argv: ["object", "markdown", "create", "--data", `@${jsonFile}`, "--pretty"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(atFileRun.exitCode).toBe(ExitCode.Success);
    expect(atFileRun.stderr).toBe("");
    expect(atFileRun.stdout).toContain("Created object");
    expect(atFileRun.stdout).toContain("Markdown Note");
    // biome-ignore lint/suspicious/noControlCharactersInRegex: verify no ANSI escape sequences
    expect(atFileRun.stdout).not.toMatch(/\u001b\[/);

    const stdinRun = await runCliSubprocess({
      argv: ["object", "markdown", "create", "--data", "-"],
      stdin: JSON.stringify(payload),
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(stdinRun.exitCode).toBe(ExitCode.Success);
    expect(server.requests).toHaveLength(3);
  });

  test("rejects conflicting flags, --data collisions, and --data - alongside --file - locally", async () => {
    const server = startServer();
    const mdPath = createTempFile("conflict.md", "# Conflict");

    const cases: Array<{
      argv: string[];
      stdin?: CliRunOptions["stdin"];
      expectedField?: string;
    }> = [
      {
        argv: [
          "object",
          "markdown",
          "create",
          "--structure-id",
          "RootPage",
          "--markdown",
          "# A",
          "--file",
          mdPath,
        ],
        expectedField: "markdown",
      },
      {
        argv: [
          "object",
          "markdown",
          "create",
          "--structure-id",
          "RootPage",
          "--data",
          '{"structureId":"RootTask","markdown":"# A"}',
        ],
        expectedField: "structureId",
      },
      {
        argv: [
          "object",
          "markdown",
          "create",
          "--markdown",
          "# A",
          "--data",
          '{"structureId":"RootPage","markdown":"# B"}',
        ],
        expectedField: "markdown",
      },
      {
        argv: [
          "object",
          "markdown",
          "create",
          "--file",
          mdPath,
          "--data",
          '{"structureId":"RootPage","markdown":"# B"}',
        ],
        expectedField: "markdown",
      },
      {
        argv: ["object", "markdown", "create", "--data", "-", "--file", "-"],
        stdin: "# Raw markdown\n",
      },
      {
        argv: ["object", "markdown", "create", "--data", "-", "--file", "-"],
        stdin: "",
      },
      {
        argv: ["object", "markdown", "create", "--data", "-", "--file", "-"],
        stdin: "open-idle",
      },
      {
        argv: ["object", "markdown", "create", "--markdown", "# A", "--file", "-", "--data", "-"],
        stdin: "open-idle",
        expectedField: "markdown",
      },
    ];

    for (const testCase of cases) {
      const result = await runCliSubprocess({
        argv: testCase.argv,
        ...(testCase.stdin !== undefined && { stdin: testCase.stdin }),
        env: {
          CAPACITIES_API_URL: server.url,
          CAPACITIES_API_TOKEN: server.validToken,
        },
      });
      expect(result.exitCode).toBe(ExitCode.Usage);
      expect(result.stdout).toBe("");
      const parsed = JSON.parse(result.stderr);
      expect(parsed.error.code).toBe("usage_error");
      if (testCase.expectedField !== undefined) {
        expect(parsed.error.message).toContain(testCase.expectedField);
      }
    }
    expect(server.requests).toHaveLength(0);
  });

  test("rejects missing --file, invalid structureId, and empty payloads locally", async () => {
    const server = startServer();

    for (const argv of [
      [
        "object",
        "markdown",
        "create",
        "--structure-id",
        "RootPage",
        "--file",
        join(tmpdir(), "definitely-missing-capacities-note.md"),
      ],
      ["object", "markdown", "create", "--structure-id", "../bad", "--markdown", "# Hi"],
      [
        "object",
        "markdown",
        "create",
        "--structure-id",
        "../bad",
        "--markdown",
        "# Hi",
        "--dry-run",
      ],
      ["object", "markdown", "create", "--structure-id", "RootPage\u200b", "--markdown", "# Hi"],
      ["object", "markdown", "create", "--data", "{}"],
    ]) {
      const result = await runCliSubprocess({
        argv,
        env: {
          CAPACITIES_API_URL: server.url,
          CAPACITIES_API_TOKEN: server.validToken,
        },
      });
      expect(result.exitCode).toBe(ExitCode.Usage);
      expect(result.stdout).toBe("");
      expect(JSON.parse(result.stderr).error.code).toBe("invalid_input");
    }
    expect(server.requests).toHaveLength(0);
  });

  test("supports offline --dry-run, HTTP 402 quota_reached, HTTP 429 no-retry, and schema mismatch changed: true", async () => {
    const dryRunServer = startServer();
    const dryRun = await runCliSubprocess({
      argv: [
        "object",
        "markdown",
        "create",
        "--structure-id",
        "RootPage",
        "--markdown",
        "# Preview",
        "--dry-run",
      ],
      env: { CAPACITIES_API_URL: dryRunServer.url },
    });
    expect(dryRun.exitCode).toBe(ExitCode.Success);
    expect(dryRun.stderr).toBe("");
    expect(dryRunServer.requests).toHaveLength(0);
    const preview = JSON.parse(dryRun.stdout);
    expect(preview.dryRun).toBeTrue();
    expect(preview.request.method).toBe("POST");
    expect(preview.request.url).toBe(`${dryRunServer.url}/object/markdown`);
    expect(preview.request.headers.Authorization).toBe("Bearer ***");
    expect(preview.request.body).toEqual({ structureId: "RootPage", markdown: "# Preview" });

    const quotaServer = startServer({
      handler: (req, url) =>
        req.method === "POST" && url.pathname === "/object/markdown"
          ? Response.json(
              { code: "cap_object_creation_quota_reached", message: "Monthly quota reached." },
              { status: 402 },
            )
          : undefined,
    });
    const quota = await runCliSubprocess({
      argv: ["object", "markdown", "create", "--structure-id", "RootPage", "--markdown", "# Quota"],
      env: {
        CAPACITIES_API_URL: quotaServer.url,
        CAPACITIES_API_TOKEN: quotaServer.validToken,
      },
    });
    expect(quota.exitCode).toBe(ExitCode.QuotaReached);
    expect(quota.stdout).toBe("");
    expect(JSON.parse(quota.stderr).error.code).toBe("quota_reached");

    const rateServer = startServer({
      handler: (req, url) =>
        req.method === "POST" && url.pathname === "/object/markdown"
          ? Response.json(
              { code: "cap_rate_limit_exceeded", message: "Slow down." },
              { status: 429, headers: { RateLimit: "limit=30, remaining=0, reset=19" } },
            )
          : undefined,
    });
    const rate = await runCliSubprocess({
      argv: ["object", "markdown", "create", "--structure-id", "RootPage", "--markdown", "# Rate"],
      env: {
        CAPACITIES_API_URL: rateServer.url,
        CAPACITIES_API_TOKEN: rateServer.validToken,
      },
    });
    expect(rate.exitCode).toBe(ExitCode.RateLimited);
    expect(rateServer.requests).toHaveLength(1);
    const rateErr = JSON.parse(rate.stderr).error;
    expect(rateErr.code).toBe("rate_limited");
    expect(rateErr.retryable).toBeTrue();
    expect(rateErr.details.retryAfterSeconds).toBe(19);

    const mismatchObjServer = startServer({
      createdObjectMarkdown: { id: "not-a-uuid", changed: false, futureField: 1 },
    });
    const mismatchObj = await runCliSubprocess({
      argv: [
        "object",
        "markdown",
        "create",
        "--structure-id",
        "RootPage",
        "--markdown",
        "# Mismatch",
      ],
      env: {
        CAPACITIES_API_URL: mismatchObjServer.url,
        CAPACITIES_API_TOKEN: mismatchObjServer.validToken,
      },
    });
    expect(mismatchObj.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(mismatchObj.stderr).warning.code).toBe("response_schema_mismatch");
    expect(JSON.parse(mismatchObj.stdout)).toEqual({
      id: "not-a-uuid",
      changed: true,
      futureField: 1,
    });

    const mismatchNullServer = startServer({ createdObjectMarkdown: null });
    const mismatchNull = await runCliSubprocess({
      argv: ["object", "markdown", "create", "--structure-id", "RootPage", "--markdown", "# Null"],
      env: {
        CAPACITIES_API_URL: mismatchNullServer.url,
        CAPACITIES_API_TOKEN: mismatchNullServer.validToken,
      },
    });
    expect(mismatchNull.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(mismatchNull.stderr).warning.code).toBe("response_schema_mismatch");
    expect(JSON.parse(mismatchNull.stdout)).toEqual({ changed: true, data: null });
  });
});

describe("object markdown update (subprocess e2e)", () => {
  test("updates object frontmatter with --markdown, --file, --file -, and --data", async () => {
    const server = startServer();
    const frontmatter = "---\ndescription: Updated from frontmatter\n---\n";
    const mdPath = createTempFile("frontmatter.md", frontmatter);
    const dataPayload = { markdown: frontmatter };
    const jsonPath = createTempFile("update-markdown.json", JSON.stringify(dataPayload));

    const viaFlag = await runCliSubprocess({
      argv: ["object", "markdown", "update", OBJECT_FIXTURE.id, "--markdown", frontmatter],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(viaFlag.exitCode).toBe(ExitCode.Success);
    expect(viaFlag.stderr).toBe("");
    expect(JSON.parse(viaFlag.stdout)).toEqual({
      changed: true,
      ...UPDATED_OBJECT_MARKDOWN_FIXTURE,
    });
    expect(server.requests[0]?.method).toBe("PATCH");
    expect(server.requests[0]?.pathname).toBe("/object/markdown");
    expect(JSON.parse(server.requests[0]?.body ?? "{}")).toEqual({
      id: OBJECT_FIXTURE.id,
      markdown: frontmatter,
    });

    const viaFile = await runCliSubprocess({
      argv: ["object", "markdown", "update", OBJECT_FIXTURE.id, "--file", mdPath, "--pretty"],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(viaFile.exitCode).toBe(ExitCode.Success);
    expect(viaFile.stdout).toContain("Updated object");
    expect(viaFile.stdout).toContain("Updated from frontmatter");
    // biome-ignore lint/suspicious/noControlCharactersInRegex: verify no ANSI escape sequences
    expect(viaFile.stdout).not.toMatch(/\u001b\[/);

    const viaFileStdin = await runCliSubprocess({
      argv: ["object", "markdown", "update", OBJECT_FIXTURE.id, "--file", "-"],
      stdin: frontmatter,
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(viaFileStdin.exitCode).toBe(ExitCode.Success);

    const viaDataInline = await runCliSubprocess({
      argv: [
        "object",
        "markdown",
        "update",
        OBJECT_FIXTURE.id,
        "--data",
        JSON.stringify(dataPayload),
        "--fields",
        "changed,id,properties.title",
      ],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(viaDataInline.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(viaDataInline.stdout)).toEqual({
      changed: true,
      id: UPDATED_OBJECT_MARKDOWN_FIXTURE.id,
      properties: {
        title: UPDATED_OBJECT_MARKDOWN_FIXTURE.properties.title,
      },
    });

    const viaDataAtFile = await runCliSubprocess({
      argv: ["object", "markdown", "update", OBJECT_FIXTURE.id, "--data", `@${jsonPath}`],
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(viaDataAtFile.exitCode).toBe(ExitCode.Success);

    const viaDataStdin = await runCliSubprocess({
      argv: ["object", "markdown", "update", OBJECT_FIXTURE.id, "--data", "-"],
      stdin: JSON.stringify(dataPayload),
      env: {
        CAPACITIES_API_URL: server.url,
        CAPACITIES_API_TOKEN: server.validToken,
      },
    });
    expect(viaDataStdin.exitCode).toBe(ExitCode.Success);
    expect(server.requests).toHaveLength(6);
  });

  test("help text and schema description document ignored body and whiteboard behavior", async () => {
    const help = await runCliSubprocess({
      argv: ["object", "markdown", "update", "--help"],
    });
    expect(help.exitCode).toBe(ExitCode.Success);
    expect(help.stdout).toContain("ignored");
    expect(help.stdout).toContain("whiteboard");
    expect(help.stdout).toContain("title and tags");

    const schema = await runCliSubprocess({
      argv: ["schema", "object", "markdown", "update"],
    });
    expect(schema.exitCode).toBe(ExitCode.Success);
    const entry = JSON.parse(schema.stdout);
    expect(entry.description).toContain("Body content after the frontmatter is ignored");
    expect(entry.description).toContain("On a whiteboard, only title and tags are updated");
  });

  test("rejects conflicting inputs, invalid IDs, missing markdown, and unreadable files locally", async () => {
    const server = startServer();
    const mdPath = createTempFile("update-conflict.md", "---\ntitle: X\n---\n");

    const conflictCases: Array<{
      argv: string[];
      stdin?: CliRunOptions["stdin"];
      expectedField?: string;
    }> = [
      {
        argv: [
          "object",
          "markdown",
          "update",
          OBJECT_FIXTURE.id,
          "--data",
          '{"id":"00000000-0000-4000-8000-000000000001","markdown":"---\\n---"}',
        ],
        expectedField: "id",
      },
      {
        argv: [
          "object",
          "markdown",
          "update",
          OBJECT_FIXTURE.id,
          "--markdown",
          "---\n---",
          "--file",
          mdPath,
        ],
        expectedField: "markdown",
      },
      {
        argv: [
          "object",
          "markdown",
          "update",
          OBJECT_FIXTURE.id,
          "--markdown",
          "---\n---",
          "--data",
          '{"markdown":"---\\n---"}',
        ],
        expectedField: "markdown",
      },
      {
        argv: [
          "object",
          "markdown",
          "update",
          OBJECT_FIXTURE.id,
          "--file",
          mdPath,
          "--data",
          '{"markdown":"---\\n---"}',
        ],
        expectedField: "markdown",
      },
      {
        argv: ["object", "markdown", "update", OBJECT_FIXTURE.id, "--data", "-", "--file", "-"],
        stdin: "# Raw markdown\n",
      },
      {
        argv: ["object", "markdown", "update", OBJECT_FIXTURE.id, "--data", "-", "--file", "-"],
        stdin: "",
      },
      {
        argv: ["object", "markdown", "update", OBJECT_FIXTURE.id, "--data", "-", "--file", "-"],
        stdin: "open-idle",
      },
      {
        argv: [
          "object",
          "markdown",
          "update",
          OBJECT_FIXTURE.id,
          "--markdown",
          "# A",
          "--file",
          "-",
          "--data",
          "-",
        ],
        stdin: "open-idle",
        expectedField: "markdown",
      },
    ];

    for (const testCase of conflictCases) {
      const result = await runCliSubprocess({
        argv: testCase.argv,
        ...(testCase.stdin !== undefined && { stdin: testCase.stdin }),
        env: {
          CAPACITIES_API_URL: server.url,
          CAPACITIES_API_TOKEN: server.validToken,
        },
      });
      expect(result.exitCode).toBe(ExitCode.Usage);
      expect(result.stdout).toBe("");
      const parsed = JSON.parse(result.stderr);
      expect(parsed.error.code).toBe("usage_error");
      if (testCase.expectedField !== undefined) {
        expect(parsed.error.message).toContain(testCase.expectedField);
      }
    }

    for (const argv of [
      ["object", "markdown", "update", "../space", "--markdown", "---\n---"],
      ["object", "markdown", "update", `${OBJECT_FIXTURE.id}\u200b`, "--markdown", "---\n---"],
      ["object", "markdown", "update", "not-a-uuid", "--markdown", "---\n---"],
      ["object", "markdown", "update", "not-a-uuid", "--markdown", "---\n---", "--dry-run"],
      ["object", "markdown", "update", OBJECT_FIXTURE.id],
      [
        "object",
        "markdown",
        "update",
        OBJECT_FIXTURE.id,
        "--file",
        join(tmpdir(), "definitely-missing-frontmatter.md"),
      ],
    ]) {
      const result = await runCliSubprocess({
        argv,
        env: {
          CAPACITIES_API_URL: server.url,
          CAPACITIES_API_TOKEN: server.validToken,
        },
      });
      expect(result.exitCode).toBe(ExitCode.Usage);
      expect(result.stdout).toBe("");
      expect(JSON.parse(result.stderr).error.code).toBe("invalid_input");
    }
    expect(server.requests).toHaveLength(0);
  });

  test("supports offline --dry-run, HTTP 404 not_found, and schema mismatch preserving changed: true", async () => {
    const dryRunServer = startServer();
    const dryRun = await runCliSubprocess({
      argv: [
        "object",
        "markdown",
        "update",
        OBJECT_FIXTURE.id,
        "--markdown",
        "---\ndescription: Preview\n---",
        "--dry-run",
      ],
      env: { CAPACITIES_API_URL: dryRunServer.url },
    });
    expect(dryRun.exitCode).toBe(ExitCode.Success);
    expect(dryRun.stderr).toBe("");
    expect(dryRunServer.requests).toHaveLength(0);
    const preview = JSON.parse(dryRun.stdout);
    expect(preview.dryRun).toBeTrue();
    expect(preview.request.method).toBe("PATCH");
    expect(preview.request.url).toBe(`${dryRunServer.url}/object/markdown`);
    expect(preview.request.headers.Authorization).toBe("Bearer ***");
    expect(preview.request.body).toEqual({
      id: OBJECT_FIXTURE.id,
      markdown: "---\ndescription: Preview\n---",
    });

    const notFoundServer = startServer({
      handler: (req, url) =>
        req.method === "PATCH" && url.pathname === "/object/markdown"
          ? Response.json({ code: "cap_not_found", message: "Object not found." }, { status: 404 })
          : undefined,
    });
    const notFound = await runCliSubprocess({
      argv: ["object", "markdown", "update", OBJECT_FIXTURE.id, "--markdown", "---\ntitle: X\n---"],
      env: {
        CAPACITIES_API_URL: notFoundServer.url,
        CAPACITIES_API_TOKEN: notFoundServer.validToken,
      },
    });
    expect(notFound.exitCode).toBe(ExitCode.NotFound);
    expect(notFound.stdout).toBe("");
    expect(JSON.parse(notFound.stderr).error.code).toBe("not_found");

    const mismatchObjServer = startServer({
      updatedObjectMarkdown: { id: "not-a-uuid", changed: false, futureField: 1 },
    });
    const mismatchObj = await runCliSubprocess({
      argv: ["object", "markdown", "update", OBJECT_FIXTURE.id, "--markdown", "---\ntitle: X\n---"],
      env: {
        CAPACITIES_API_URL: mismatchObjServer.url,
        CAPACITIES_API_TOKEN: mismatchObjServer.validToken,
      },
    });
    expect(mismatchObj.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(mismatchObj.stderr).warning.code).toBe("response_schema_mismatch");
    expect(JSON.parse(mismatchObj.stdout)).toEqual({
      id: "not-a-uuid",
      changed: true,
      futureField: 1,
    });

    const mismatchServer = startServer({
      updatedObjectMarkdown: ["unexpected"],
    });
    const mismatch = await runCliSubprocess({
      argv: ["object", "markdown", "update", OBJECT_FIXTURE.id, "--markdown", "---\ntitle: X\n---"],
      env: {
        CAPACITIES_API_URL: mismatchServer.url,
        CAPACITIES_API_TOKEN: mismatchServer.validToken,
      },
    });
    expect(mismatch.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(mismatch.stderr).warning.code).toBe("response_schema_mismatch");
    expect(JSON.parse(mismatch.stdout)).toEqual({ changed: true, data: ["unexpected"] });
  });
});
