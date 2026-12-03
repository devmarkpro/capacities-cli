import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PUBLIC_API_VERSION } from "@capacities/api";
import { mediaUploadCommand } from "../../src/commands/media";
import { ExitCode } from "../../src/core/exit-codes";
import { MEDIA_OBJECT_FIXTURE, MEDIA_UPLOAD_INIT_FIXTURE } from "../fixtures/api";
import { type FakeCapacitiesServer, startFakeCapacitiesServer } from "./fake-server";
import { runCliSubprocess } from "./runner";

const COLLECTION_ID = "f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01";
const UPLOAD_ID = MEDIA_UPLOAD_INIT_FIXTURE.id;

const activeServers: FakeCapacitiesServer[] = [];
const tempDirs: string[] = [];

function startServer(...args: Parameters<typeof startFakeCapacitiesServer>) {
  const server = startFakeCapacitiesServer(...args);
  activeServers.push(server);
  return server;
}

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "capacities-media-e2e-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (activeServers.length > 0) {
    activeServers.pop()?.stop();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("media upload (subprocess e2e)", () => {
  test("single-part upload infers MIME type, sends binary part, completes, and returns changed: true", async () => {
    const server = startServer({ mediaUpload: { partSize: 1024 } });
    const dir = await makeTempDir();
    const filePath = join(dir, "diagram.png");
    const fileBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    await writeFile(filePath, fileBytes);

    const result = await runCliSubprocess({
      argv: ["media", "upload", filePath, "--title", "Architecture diagram"],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");

    const output = JSON.parse(result.stdout);
    const expectedOutput = {
      ...MEDIA_OBJECT_FIXTURE,
      id: UPLOAD_ID,
      collections: [],
      properties: {
        ...MEDIA_OBJECT_FIXTURE.properties,
        title: { type: "title" as const, title: { value: "Architecture diagram" } },
        media_MIMEType: { type: "text" as const, text: { value: "image/png" } },
        media_fileSize: { type: "number" as const, number: { value: fileBytes.byteLength } },
      },
      changed: true,
    };
    expect(mediaUploadCommand.output.parse(output)).toEqual(expectedOutput);
    expect(output).toEqual(expectedOutput);

    expect(server.requests.map((r) => `${r.method} ${r.pathname}`)).toEqual([
      "POST /object/media/upload",
      "PUT /object/media/upload/part",
      "POST /object/media/upload/complete",
    ]);

    const initBody = JSON.parse(server.requests[0]?.body ?? "{}");
    expect(initBody).toEqual({
      fileName: "diagram.png",
      fileSize: fileBytes.byteLength,
      fileType: "image/png",
      title: "Architecture diagram",
    });

    const partReq = server.requests[1];
    expect(partReq?.search).toBe(`?id=${UPLOAD_ID}&partNumber=1`);
    expect(partReq?.contentType).toBe("application/octet-stream");
    expect(partReq?.binaryBody).toEqual(fileBytes);
    expect(partReq?.apiVersion).toBe(PUBLIC_API_VERSION);
    expect(partReq?.userAgent).toContain("capacities-cli/");

    const session = server.mediaUploads.get(UPLOAD_ID);
    expect(session?.status).toBe("completed");
    expect(session?.assembledBytes).toEqual(fileBytes);
  });

  test("multi-part upload follows server-provided partSize and partCount and reassembles exact bytes", async () => {
    const server = startServer({ mediaUpload: { partSize: 10 } });
    const dir = await makeTempDir();
    const filePath = join(dir, "report.pdf");
    const fileBytes = Uint8Array.from({ length: 25 }, (_, i) => (i * 7) % 256);
    await writeFile(filePath, fileBytes);

    const result = await runCliSubprocess({
      argv: ["media", "upload", filePath],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout).changed).toBeTrue();

    const partRequests = server.requests.filter((r) => r.pathname === "/object/media/upload/part");
    expect(partRequests).toHaveLength(3);
    expect(partRequests.map((r) => r.binaryBody?.byteLength)).toEqual([10, 10, 5]);
    expect(partRequests.map((r) => r.search)).toEqual([
      `?id=${UPLOAD_ID}&partNumber=1`,
      `?id=${UPLOAD_ID}&partNumber=2`,
      `?id=${UPLOAD_ID}&partNumber=3`,
    ]);

    const session = server.mediaUploads.get(UPLOAD_ID);
    expect(session?.status).toBe("completed");
    expect(session?.assembledBytes).toEqual(fileBytes);
  });

  test("supports metadata flags, --data init metadata, and omits fileType for unknown extensions", async () => {
    const server = startServer({ mediaUpload: { partSize: 64 } });
    const dir = await makeTempDir();
    const filePath = join(dir, "payload.unknownext");
    const fileBytes = new Uint8Array([11, 22, 33, 44]);
    await writeFile(filePath, fileBytes);

    const unknownExtResult = await runCliSubprocess({
      argv: [
        "media",
        "upload",
        filePath,
        "--data",
        JSON.stringify({ title: "Raw Blob", collections: [COLLECTION_ID] }),
      ],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });

    expect(unknownExtResult.exitCode).toBe(ExitCode.Success);
    const firstInit = JSON.parse(server.requests[0]?.body ?? "{}");
    expect(firstInit).toEqual({
      fileName: "payload.unknownext",
      fileSize: 4,
      title: "Raw Blob",
      collections: [COLLECTION_ID],
    });
    expect(Object.hasOwn(firstInit, "fileType")).toBeFalse();

    const overrideResult = await runCliSubprocess({
      argv: [
        "media",
        "upload",
        filePath,
        "--file-type",
        "application/pdf",
        "--file-name",
        "custom.pdf",
        "--collection",
        COLLECTION_ID,
      ],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });

    expect(overrideResult.exitCode).toBe(ExitCode.Success);
    const secondInit = JSON.parse(
      server.requests.filter((r) => r.pathname === "/object/media/upload")[1]?.body ?? "{}",
    );
    expect(secondInit).toEqual({
      fileName: "custom.pdf",
      fileSize: 4,
      fileType: "application/pdf",
      collections: [COLLECTION_ID],
    });
  });

  test("validates missing, empty, directory, stdin, conflicts, fileSize in --data, and unsafe IDs locally", async () => {
    const server = startServer();
    const dir = await makeTempDir();
    const emptyFile = join(dir, "empty.bin");
    const validFile = join(dir, "valid.png");
    await writeFile(emptyFile, new Uint8Array());
    await writeFile(validFile, new Uint8Array([1, 2, 3]));

    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const invalidFileCases: Array<readonly string[]> = [
      ["media", "upload", join(dir, "missing.png")],
      ["media", "upload", emptyFile],
      ["media", "upload", dir],
      ["media", "upload", "-"],
      ["media", "upload", validFile, "--collection", "../bad"],
    ];

    for (const argv of invalidFileCases) {
      const res = await runCliSubprocess({ argv, env });
      expect(res.exitCode).toBe(ExitCode.Usage);
      expect(res.stdout).toBe("");
      expect(JSON.parse(res.stderr).error.code).toBe("invalid_input");
    }

    const usageErrorCases: Array<{ readonly argv: readonly string[]; readonly expected: string }> =
      [
        {
          argv: ["media", "upload", validFile, "--title", "A", "--data", '{"title":"B"}'],
          expected: "title",
        },
        {
          argv: [
            "media",
            "upload",
            validFile,
            "--collection",
            COLLECTION_ID,
            "--data",
            JSON.stringify({ collections: [COLLECTION_ID] }),
          ],
          expected: "collections",
        },
        {
          argv: ["media", "upload", validFile, "--data", '{"fileSize":99}'],
          expected: "fileSize",
        },
        {
          argv: ["media", "upload", validFile, "--data", JSON.stringify({ resume: UPLOAD_ID })],
          expected: "resume",
        },
        {
          argv: ["media", "upload", validFile, "--data", '{"partSize":10}'],
          expected: "partSize",
        },
        {
          argv: ["media", "upload", validFile, "--data", '{"startPart":1}'],
          expected: "startPart",
        },
        {
          argv: ["media", "upload", validFile, "--resume", UPLOAD_ID],
          expected: "--part-size",
        },
        {
          argv: ["media", "upload", validFile, "--part-size", "10"],
          expected: "--resume",
        },
        {
          argv: [
            "media",
            "upload",
            validFile,
            "--resume",
            UPLOAD_ID,
            "--part-size",
            "10",
            "--start-part",
            "1",
            "--title",
            "Nope",
          ],
          expected: "--resume",
        },
        {
          argv: [
            "media",
            "upload",
            validFile,
            "--resume",
            UPLOAD_ID,
            "--part-size",
            "10",
            "--start-part",
            "1",
            "--data",
            "{}",
          ],
          expected: "--resume",
        },
      ];

    for (const testCase of usageErrorCases) {
      const res = await runCliSubprocess({ argv: testCase.argv, env });
      expect(res.exitCode).toBe(ExitCode.Usage);
      expect(res.stdout).toBe("");
      const err = JSON.parse(res.stderr).error;
      expect(err.code).toBe("usage_error");
      expect(err.message).toContain(testCase.expected);
    }

    const invalidResumeValueCases: Array<readonly string[]> = [
      [
        "media",
        "upload",
        validFile,
        "--resume",
        "../bad",
        "--part-size",
        "10",
        "--start-part",
        "1",
      ],
      [
        "media",
        "upload",
        validFile,
        "--resume",
        UPLOAD_ID,
        "--part-size",
        "0",
        "--start-part",
        "1",
      ],
      [
        "media",
        "upload",
        validFile,
        "--resume",
        UPLOAD_ID,
        "--part-size",
        "10",
        "--start-part",
        "0",
      ],
      [
        "media",
        "upload",
        validFile,
        "--resume",
        UPLOAD_ID,
        "--part-size",
        "10",
        "--start-part",
        "3",
      ],
    ];

    for (const argv of invalidResumeValueCases) {
      const res = await runCliSubprocess({ argv, env });
      expect(res.exitCode).toBe(ExitCode.Usage);
      expect(res.stdout).toBe("");
      expect(JSON.parse(res.stderr).error.code).toBe("invalid_input");
    }

    expect(server.requests).toHaveLength(0);
  });

  test("auto-aborts cleanly on non-retryable mid-upload failure", async () => {
    const server = startServer({
      mediaUpload: {
        partSize: 10,
        failRules: [{ on: 2, status: 400, code: "cap_invalid_input", message: "Bad chunk" }],
      },
    });
    const dir = await makeTempDir();
    const filePath = join(dir, "bad.bin");
    await writeFile(filePath, new Uint8Array(25));

    const result = await runCliSubprocess({
      argv: ["media", "upload", filePath],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });

    expect(result.exitCode).toBe(ExitCode.Usage);
    expect(result.stdout).toBe("");
    const err = JSON.parse(result.stderr).error;
    expect(err.code).toBe("invalid_input");
    expect(err.details.uploadId).toBe(UPLOAD_ID);
    expect(err.details.aborted).toBeTrue();

    expect(server.requests.map((r) => `${r.method} ${r.pathname}`)).toEqual([
      "POST /object/media/upload",
      "PUT /object/media/upload/part",
      "PUT /object/media/upload/part",
      "POST /object/media/upload/abort",
    ]);
    expect(server.mediaUploads.get(UPLOAD_ID)?.status).toBe("aborted");
  });

  test("warns with media_upload_abort_failed and preserves original error when cleanup abort also fails", async () => {
    const server = startServer({
      mediaUpload: {
        partSize: 10,
        failRules: [
          { on: 2, status: 400, code: "cap_invalid_input", message: "Bad chunk" },
          { on: "abort", status: 500, code: "cap_server_error", message: "Abort failed" },
        ],
      },
    });
    const dir = await makeTempDir();
    const filePath = join(dir, "bad.bin");
    await writeFile(filePath, new Uint8Array(25));

    const result = await runCliSubprocess({
      argv: ["media", "upload", filePath],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });

    expect(result.exitCode).toBe(ExitCode.Usage);
    expect(result.stdout).toBe("");
    const stderrLines = result.stderr
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(stderrLines[0].warning.code).toBe("media_upload_abort_failed");
    const err = stderrLines[1].error;
    expect(err.code).toBe("invalid_input");
    expect(err.details.uploadId).toBe(UPLOAD_ID);
    expect(err.details.aborted).toBeFalse();
    expect(
      err.nextSteps.some((step: { command: string }) =>
        step.command.includes(`media abort ${UPLOAD_ID}`),
      ),
    ).toBeTrue();
  });

  test("leaves upload resumable on HTTP 429 mid-upload without retrying or aborting, and --resume completes it", async () => {
    const server = startServer({
      mediaUpload: {
        partSize: 10,
        failRules: [
          {
            on: 2,
            status: 429,
            code: "cap_rate_limit_exceeded",
            message: "Part rate limit reached",
            resetSeconds: 37,
            limit: 120,
            times: 1,
          },
        ],
      },
    });
    const dir = await makeTempDir();
    const filePath = join(dir, "large.bin");
    const fileBytes = Uint8Array.from({ length: 25 }, (_, i) => i + 1);
    await writeFile(filePath, fileBytes);
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const first = await runCliSubprocess({
      argv: ["media", "upload", filePath, "--title", "Big Asset"],
      env,
    });

    expect(first.exitCode).toBe(ExitCode.RateLimited);
    expect(first.stdout).toBe("");
    const err = JSON.parse(first.stderr).error;
    expect(err.code).toBe("rate_limited");
    expect(err.retryable).toBeTrue();
    expect(err.details.uploadId).toBe(UPLOAD_ID);
    expect(err.details.nextPartNumber).toBe(2);
    expect(err.details.partSize).toBe(10);
    expect(err.details.partCount).toBe(3);
    expect(err.details.expiresAt).toBe(server.mediaUploads.get(UPLOAD_ID)?.expiresAt);
    expect(err.details.retryAfterSeconds).toBe(37);
    expect(Array.isArray(err.details.argv)).toBeTrue();
    expect(err.nextSteps).toHaveLength(2);
    expect(err.nextSteps[0].command).toContain("--resume");
    expect(err.nextSteps[1].command).toContain(`media abort ${UPLOAD_ID}`);

    // Neither retried nor aborted.
    expect(server.requests.map((r) => `${r.method} ${r.pathname}`)).toEqual([
      "POST /object/media/upload",
      "PUT /object/media/upload/part",
      "PUT /object/media/upload/part",
    ]);
    expect(server.mediaUploads.get(UPLOAD_ID)?.status).toBe("pending");

    // Re-run using exact details.argv (dropping binary name "capacities").
    const resumeArgv = (err.details.argv as string[]).slice(1);
    const resumed = await runCliSubprocess({ argv: resumeArgv, env });

    expect(resumed.exitCode).toBe(ExitCode.Success);
    expect(resumed.stderr).toBe("");
    const completed = JSON.parse(resumed.stdout);
    expect(completed.changed).toBeTrue();
    expect(completed.id).toBe(UPLOAD_ID);

    // Total requests: init(1) + part1 + failed part2 + resumed part2 + part3 + complete.
    expect(server.requests.map((r) => `${r.method} ${r.pathname}`)).toEqual([
      "POST /object/media/upload",
      "PUT /object/media/upload/part",
      "PUT /object/media/upload/part",
      "PUT /object/media/upload/part",
      "PUT /object/media/upload/part",
      "POST /object/media/upload/complete",
    ]);
    expect(server.mediaUploads.get(UPLOAD_ID)?.status).toBe("completed");
    expect(server.mediaUploads.get(UPLOAD_ID)?.assembledBytes).toEqual(fileBytes);
  });

  test("leaves upload resumable on HTTP 503 mid-upload and on HTTP 429 during /complete", async () => {
    const server = startServer({
      mediaUpload: {
        partSize: 10,
        failRules: [
          { on: 2, status: 503, code: "cap_service_unavailable", times: 1 },
          {
            on: "complete",
            status: 429,
            code: "cap_rate_limit_exceeded",
            resetSeconds: 12,
            limit: 20,
            times: 1,
          },
        ],
      },
    });
    const dir = await makeTempDir();
    const filePath = join(dir, "asset.bin");
    const fileBytes = Uint8Array.from({ length: 15 }, (_, i) => i + 10);
    await writeFile(filePath, fileBytes);
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const first = await runCliSubprocess({ argv: ["media", "upload", filePath], env });
    expect(first.exitCode).toBe(ExitCode.Server);
    const firstErr = JSON.parse(first.stderr).error;
    expect(firstErr.code).toBe("server_error");
    expect(firstErr.retryable).toBeTrue();
    expect(firstErr.details.nextPartNumber).toBe(2);
    expect(firstErr.details.expiresAt).toBe(server.mediaUploads.get(UPLOAD_ID)?.expiresAt);
    expect(server.mediaUploads.get(UPLOAD_ID)?.status).toBe("pending");

    // Resume from part 2 -> uploads part 2, then hits 429 on /complete (omits expiresAt on resumed re-failure).
    const second = await runCliSubprocess({
      argv: (firstErr.details.argv as string[]).slice(1),
      env,
    });
    expect(second.exitCode).toBe(ExitCode.RateLimited);
    const secondErr = JSON.parse(second.stderr).error;
    expect(secondErr.code).toBe("rate_limited");
    expect(secondErr.details.nextPartNumber).toBeNull();
    expect(secondErr.details.retryAfterSeconds).toBe(12);
    expect(secondErr.details.expiresAt).toBeUndefined();
    expect(secondErr.details.argv).toContain("--start-part");
    expect(secondErr.details.argv).toContain("3");

    // Resume directly at completion (0 additional part uploads).
    const requestCountBeforeFinal = server.requests.length;
    const third = await runCliSubprocess({
      argv: (secondErr.details.argv as string[]).slice(1),
      env,
    });
    expect(third.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(third.stdout).changed).toBeTrue();
    expect(
      server.requests.slice(requestCountBeforeFinal).map((r) => `${r.method} ${r.pathname}`),
    ).toEqual(["POST /object/media/upload/complete"]);
    expect(server.mediaUploads.get(UPLOAD_ID)?.assembledBytes).toEqual(fileBytes);
  });

  test("fails closed with api_error and aborts when init returns inconsistent part geometry", async () => {
    const server = startServer({
      mediaUpload: {
        requireExistingSessionForAbort: true,
        initResponseOverride: {
          ...MEDIA_UPLOAD_INIT_FIXTURE,
          fileSize: 25,
          partSize: 10,
          partCount: 1,
        },
      },
    });
    const dir = await makeTempDir();
    const filePath = join(dir, "bad-init.png");
    await writeFile(filePath, new Uint8Array(25));

    const result = await runCliSubprocess({
      argv: ["media", "upload", filePath],
      env: { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken },
    });

    expect(result.exitCode).toBe(ExitCode.General);
    expect(result.stdout).toBe("");
    const err = JSON.parse(result.stderr).error;
    expect(err.code).toBe("api_error");
    expect(err.details.uploadId).toBe(UPLOAD_ID);
    expect(err.details.aborted).toBeTrue();
    expect(server.requests.map((r) => `${r.method} ${r.pathname}`)).toEqual([
      "POST /object/media/upload",
      "POST /object/media/upload/abort",
    ]);
    expect(server.mediaUploads.get(UPLOAD_ID)?.status).toBe("aborted");
  });

  test("leaves upload resumable on mid-upload timeout and does not auto-abort non-retryable --resume errors", async () => {
    const dir = await makeTempDir();
    const filePath = join(dir, "slow.bin");
    await writeFile(filePath, new Uint8Array(15));

    const timeoutServer = startServer({
      mediaUpload: {
        partSize: 10,
        failRules: [
          { on: 2, status: 503, code: "cap_service_unavailable", delayMs: 1200, times: 1 },
        ],
      },
    });
    const timeoutResult = await runCliSubprocess({
      argv: ["media", "upload", filePath, "--timeout", "0.5"],
      env: {
        CAPACITIES_API_URL: timeoutServer.url,
        CAPACITIES_API_TOKEN: timeoutServer.validToken,
      },
    });
    expect(timeoutResult.exitCode).toBe(ExitCode.Network);
    expect(timeoutResult.stdout).toBe("");
    const timeoutErr = JSON.parse(timeoutResult.stderr).error;
    expect(timeoutErr.code).toBe("timeout");
    expect(timeoutErr.retryable).toBeTrue();
    expect(timeoutErr.details.uploadId).toBe(UPLOAD_ID);
    expect(timeoutErr.details.nextPartNumber).toBe(2);
    expect(timeoutErr.details.fileSize).toBe(15);
    expect(
      timeoutServer.requests.some((r) => r.pathname === "/object/media/upload/abort"),
    ).toBeFalse();

    const expiredServer = startServer();
    const expiredResult = await runCliSubprocess({
      argv: [
        "media",
        "upload",
        filePath,
        "--resume",
        UPLOAD_ID,
        "--part-size",
        "10",
        "--start-part",
        "2",
      ],
      env: {
        CAPACITIES_API_URL: expiredServer.url,
        CAPACITIES_API_TOKEN: expiredServer.validToken,
      },
    });
    expect(expiredResult.exitCode).toBe(ExitCode.NotFound);
    expect(expiredResult.stdout).toBe("");
    const expiredErr = JSON.parse(expiredResult.stderr).error;
    expect(expiredErr.code).toBe("not_found");
    expect(expiredErr.details.aborted).toBeFalse();
    expect(
      expiredErr.nextSteps.some((step: { command: string }) =>
        step.command.includes(`object get ${UPLOAD_ID}`),
      ),
    ).toBeTrue();
    expect(
      expiredServer.requests.some((r) => r.pathname === "/object/media/upload/abort"),
    ).toBeFalse();

    const badPartServer = startServer({
      mediaUpload: {
        partSize: 10,
        partResponseOverride: { number: 1, size: 999 },
      },
    });
    const badPartResult = await runCliSubprocess({
      argv: ["media", "upload", filePath],
      env: {
        CAPACITIES_API_URL: badPartServer.url,
        CAPACITIES_API_TOKEN: badPartServer.validToken,
      },
    });
    expect(badPartResult.exitCode).toBe(ExitCode.General);
    expect(badPartResult.stdout).toBe("");
    expect(JSON.parse(badPartResult.stderr).error.code).toBe("api_error");
    expect(badPartServer.mediaUploads.get(UPLOAD_ID)?.status).toBe("aborted");
  });

  test("supports offline --dry-run (fresh and resume) without token or network calls", async () => {
    const server = startServer();
    const dir = await makeTempDir();
    const filePath = join(dir, "diagram.png");
    await writeFile(filePath, new Uint8Array(25));
    const env = { CAPACITIES_API_URL: server.url };

    const freshDryRun = await runCliSubprocess({
      argv: ["media", "upload", filePath, "--title", "Preview", "--dry-run"],
      env,
    });
    expect(freshDryRun.exitCode).toBe(ExitCode.Success);
    expect(freshDryRun.stderr).toBe("");
    const freshData = JSON.parse(freshDryRun.stdout);
    expect(freshData.dryRun).toBeTrue();
    expect(freshData.request.method).toBe("POST");
    expect(freshData.request.url).toBe(`${server.url}/object/media/upload`);
    expect(freshData.request.body).toEqual({
      fileName: "diagram.png",
      fileSize: 25,
      fileType: "image/png",
      title: "Preview",
    });
    expect(freshData.request.headers.Authorization).toBe("Bearer ***");

    const resumeDryRun = await runCliSubprocess({
      argv: [
        "media",
        "upload",
        filePath,
        "--resume",
        UPLOAD_ID,
        "--part-size",
        "10",
        "--start-part",
        "3",
        "--dry-run",
      ],
      env,
    });
    expect(resumeDryRun.exitCode).toBe(ExitCode.Success);
    const resumeData = JSON.parse(resumeDryRun.stdout);
    expect(resumeData.dryRun).toBeTrue();
    expect(resumeData.request.method).toBe("PUT");
    expect(resumeData.request.query).toEqual({ id: UPLOAD_ID, partNumber: "3" });
    expect(resumeData.request.headers["Content-Type"]).toBe("application/octet-stream");
    expect(resumeData.request.body).toEqual({
      contentType: "application/octet-stream",
      byteLength: 5,
    });

    const completeDryRun = await runCliSubprocess({
      argv: [
        "media",
        "upload",
        filePath,
        "--resume",
        UPLOAD_ID,
        "--part-size",
        "10",
        "--start-part",
        "4",
        "--dry-run",
      ],
      env,
    });
    expect(completeDryRun.exitCode).toBe(ExitCode.Success);
    const completeData = JSON.parse(completeDryRun.stdout);
    expect(completeData.request.method).toBe("POST");
    expect(completeData.request.url).toBe(`${server.url}/object/media/upload/complete`);
    expect(completeData.request.body).toEqual({ id: UPLOAD_ID });

    const missingDryRun = await runCliSubprocess({
      argv: ["media", "upload", join(dir, "nope.png"), "--dry-run"],
      env,
    });
    expect(missingDryRun.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(missingDryRun.stderr).error.code).toBe("invalid_input");

    const emptyFile = join(dir, "empty.png");
    await writeFile(emptyFile, new Uint8Array());
    const emptyDryRun = await runCliSubprocess({
      argv: ["media", "upload", emptyFile, "--dry-run"],
      env,
    });
    expect(emptyDryRun.exitCode).toBe(ExitCode.Usage);
    expect(JSON.parse(emptyDryRun.stderr).error.code).toBe("invalid_input");

    expect(server.requests).toHaveLength(0);
  });

  test("supports --pretty without ANSI escapes and --fields projection / validation", async () => {
    const server = startServer({ mediaUpload: { partSize: 1024 } });
    const dir = await makeTempDir();
    const filePath = join(dir, "diagram.png");
    await writeFile(filePath, new Uint8Array([1, 2, 3, 4]));
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const pretty = await runCliSubprocess({ argv: ["media", "upload", filePath, "--pretty"], env });
    expect(pretty.exitCode).toBe(ExitCode.Success);
    expect(pretty.stderr).toBe("");
    expect(pretty.stdout).toContain("Uploaded media object");
    expect(pretty.stdout).toContain(UPLOAD_ID);
    expect(pretty.stdout).not.toContain("\u001b[");

    const fields = await runCliSubprocess({
      argv: ["media", "upload", filePath, "--fields", "changed,id,structureId"],
      env,
    });
    expect(fields.exitCode).toBe(ExitCode.Success);
    const fieldsData = JSON.parse(fields.stdout);
    expect(Object.keys(fieldsData).sort()).toEqual(["changed", "id", "structureId"]);
    expect(fieldsData.changed).toBeTrue();
    expect(fieldsData.structureId).toBe("MediaImage");
    expect(server.mediaUploads.get(fieldsData.id)?.status).toBe("completed");

    const requestsBeforeBadField = server.requests.length;
    const badField = await runCliSubprocess({
      argv: ["media", "upload", filePath, "--fields", "nope"],
      env,
    });
    expect(badField.exitCode).toBe(ExitCode.Usage);
    expect(badField.stdout).toBe("");
    expect(JSON.parse(badField.stderr).error.code).toBe("usage_error");
    expect(server.requests).toHaveLength(requestsBeforeBadField);
  });
});

describe("media abort (subprocess e2e)", () => {
  test("aborts a pending upload with positional ID or --data and handles empty 200 OK cleanly", async () => {
    const server = startServer({ mediaUpload: { requireExistingSessionForAbort: true } });
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const initPendingSession = async (fileName: string): Promise<string> => {
      const response = await fetch(`${server.url}/object/media/upload`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${server.validToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ fileName, fileSize: 10, fileType: "image/png" }),
      });
      expect(response.status).toBe(200);
      const created = (await response.json()) as { id: string };
      expect(server.mediaUploads.get(created.id)?.status).toBe("pending");
      return created.id;
    };

    const firstId = await initPendingSession("first.png");
    const positional = await runCliSubprocess({ argv: ["media", "abort", firstId], env });
    expect(positional.exitCode).toBe(ExitCode.Success);
    expect(positional.stderr).toBe("");
    expect(JSON.parse(positional.stdout)).toEqual({
      changed: true,
      id: firstId,
      aborted: true,
    });
    expect(server.mediaUploads.get(firstId)?.status).toBe("aborted");

    const secondId = await initPendingSession("second.png");
    expect(secondId).not.toBe(firstId);
    const viaData = await runCliSubprocess({
      argv: ["media", "abort", "--data", JSON.stringify({ id: secondId })],
      env,
    });
    expect(viaData.exitCode).toBe(ExitCode.Success);
    expect(viaData.stderr).toBe("");
    expect(JSON.parse(viaData.stdout)).toEqual({
      changed: true,
      id: secondId,
      aborted: true,
    });
    expect(server.mediaUploads.get(secondId)?.status).toBe("aborted");
  });

  test("rejects conflicting id, unsafe/invalid UUIDs, and supports offline --dry-run, --pretty, and --fields", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const conflict = await runCliSubprocess({
      argv: ["media", "abort", UPLOAD_ID, "--data", JSON.stringify({ id: UPLOAD_ID })],
      env,
    });
    expect(conflict.exitCode).toBe(ExitCode.Usage);
    expect(conflict.stdout).toBe("");
    expect(JSON.parse(conflict.stderr).error.code).toBe("usage_error");

    const invalidId = await runCliSubprocess({ argv: ["media", "abort", "../bad"], env });
    expect(invalidId.exitCode).toBe(ExitCode.Usage);
    expect(invalidId.stdout).toBe("");
    expect(JSON.parse(invalidId.stderr).error.code).toBe("invalid_input");

    const dryRun = await runCliSubprocess({
      argv: ["media", "abort", UPLOAD_ID, "--dry-run"],
      env: { CAPACITIES_API_URL: server.url },
    });
    expect(dryRun.exitCode).toBe(ExitCode.Success);
    expect(dryRun.stderr).toBe("");
    const dryData = JSON.parse(dryRun.stdout);
    expect(dryData.dryRun).toBeTrue();
    expect(dryData.request.method).toBe("POST");
    expect(dryData.request.url).toBe(`${server.url}/object/media/upload/abort`);
    expect(dryData.request.body).toEqual({ id: UPLOAD_ID });
    expect(dryData.request.headers.Authorization).toBe("Bearer ***");
    expect(server.requests).toHaveLength(0);

    const pretty = await runCliSubprocess({ argv: ["media", "abort", UPLOAD_ID, "--pretty"], env });
    expect(pretty.exitCode).toBe(ExitCode.Success);
    expect(pretty.stdout).toContain("Aborted media upload");
    expect(pretty.stdout).not.toContain("\u001b[");

    const fields = await runCliSubprocess({
      argv: ["media", "abort", UPLOAD_ID, "--fields", "id,aborted"],
      env,
    });
    expect(fields.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(fields.stdout)).toEqual({ id: UPLOAD_ID, aborted: true });

    const requestCountBeforeBadField = server.requests.length;
    const badField = await runCliSubprocess({
      argv: ["media", "abort", UPLOAD_ID, "--fields", "nope"],
      env,
    });
    expect(badField.exitCode).toBe(ExitCode.Usage);
    expect(badField.stdout).toBe("");
    expect(JSON.parse(badField.stderr).error.code).toBe("usage_error");
    expect(server.requests.length).toBe(requestCountBeforeBadField);
  });

  test("maps HTTP 404, HTTP 401 (without token leak), and HTTP 429 (without retrying)", async () => {
    const notFoundServer = startServer({ mediaUpload: { requireExistingSessionForAbort: true } });
    const notFound = await runCliSubprocess({
      argv: ["media", "abort", UPLOAD_ID],
      env: {
        CAPACITIES_API_URL: notFoundServer.url,
        CAPACITIES_API_TOKEN: notFoundServer.validToken,
      },
    });
    expect(notFound.exitCode).toBe(ExitCode.NotFound);
    expect(notFound.stdout).toBe("");
    expect(JSON.parse(notFound.stderr).error.code).toBe("not_found");

    const secretToken = "cap-api-supersecretmedia999";
    const authFail = await runCliSubprocess({
      argv: ["media", "abort", UPLOAD_ID],
      env: { CAPACITIES_API_URL: notFoundServer.url, CAPACITIES_API_TOKEN: secretToken },
    });
    expect(authFail.exitCode).toBe(ExitCode.Auth);
    expect(authFail.stdout).toBe("");
    expect(authFail.stderr).not.toContain("supersecretmedia999");
    expect(JSON.parse(authFail.stderr).error.code).toBe("not_authenticated");

    const rateLimitServer = startServer({
      mediaUpload: {
        failRules: [
          {
            on: "abort",
            status: 429,
            code: "cap_rate_limit_exceeded",
            resetSeconds: 21,
            limit: 20,
          },
        ],
      },
    });
    const rateLimited = await runCliSubprocess({
      argv: ["media", "abort", UPLOAD_ID],
      env: {
        CAPACITIES_API_URL: rateLimitServer.url,
        CAPACITIES_API_TOKEN: rateLimitServer.validToken,
      },
    });
    expect(rateLimited.exitCode).toBe(ExitCode.RateLimited);
    expect(rateLimited.stdout).toBe("");
    const err = JSON.parse(rateLimited.stderr).error;
    expect(err.code).toBe("rate_limited");
    expect(err.retryable).toBeTrue();
    expect(err.details.retryAfterSeconds).toBe(21);
    expect(rateLimitServer.requests).toHaveLength(1);
  });
});
