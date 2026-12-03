import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, open, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type FakeCapacitiesServer,
  startFakeCapacitiesServer,
} from "../../../test/e2e/fake-server";
import { MEDIA_UPLOAD_INIT_FIXTURE } from "../../../test/fixtures/api";
import { MemoryTokenStore } from "../../auth/token-store";
import { runCli } from "../../cli/run";
import type { Runtime } from "../../cli/runtime";
import { CliError } from "../../core/errors";
import { ExitCode } from "../../core/exit-codes";
import { buildMediaUploadFreshArgv, buildMediaUploadResumeArgv, readFilePart } from "./index";
import { inferMimeType } from "./mime";

const COLLECTION_ID = "f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01";
const UPLOAD_ID = MEDIA_UPLOAD_INIT_FIXTURE.id;

const tempDirs: string[] = [];
const servers: FakeCapacitiesServer[] = [];

function startServer(options?: Parameters<typeof startFakeCapacitiesServer>[0]) {
  const server = startFakeCapacitiesServer(options);
  servers.push(server);
  return server;
}

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "capacities-media-unit-"));
  tempDirs.push(dir);
  return dir;
}

function createInProcessRuntime(
  env: Record<string, string | undefined> = {},
  customFetch: Runtime["fetch"] = fetch,
) {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const runtime: Runtime = {
    env,
    stdout: { isTTY: false, write: (text) => stdoutChunks.push(text) },
    stderr: { isTTY: false, write: (text) => stderrChunks.push(text) },
    stdin: {
      isTTY: false,
      readAll: async () => "",
      readSecret: async () => "",
      readLine: async () => "",
    },
    fetch: customFetch,
    tokenStore: new MemoryTokenStore(),
    readFile: async (path) => Bun.file(path).text(),
  };
  return {
    runtime,
    stdout: () => stdoutChunks.join(""),
    stderr: () => stderrChunks.join(""),
  };
}

afterEach(async () => {
  while (servers.length > 0) {
    servers.pop()?.stop();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("inferMimeType", () => {
  test("infers common image, document, audio, video, and archive MIME types case-insensitively", () => {
    expect(inferMimeType("diagram.png")).toBe("image/png");
    expect(inferMimeType("PHOTO.JPG")).toBe("image/jpeg");
    expect(inferMimeType("photo.jpeg")).toBe("image/jpeg");
    expect(inferMimeType("report.PDF")).toBe("application/pdf");
    expect(inferMimeType("track.mp3")).toBe("audio/mpeg");
    expect(inferMimeType("voice.opus")).toBe("audio/ogg");
    expect(inferMimeType("clip.mp4")).toBe("video/mp4");
    expect(inferMimeType("notes.md")).toBe("text/markdown");
    expect(inferMimeType("archive.zip")).toBe("application/zip");
  });

  test("returns undefined when extension is missing or unrecognized", () => {
    expect(inferMimeType("README")).toBeUndefined();
    expect(inferMimeType("blob.unknownext")).toBeUndefined();
  });
});

describe("buildMediaUploadResumeArgv", () => {
  test("strips init metadata flags, --data, and prior resume flags while preserving globals and -- tail", () => {
    const result = buildMediaUploadResumeArgv(
      [
        "media",
        "upload",
        "--title",
        "Architecture diagram",
        "--collection=f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01",
        "--file-type",
        "image/png",
        "--file-name=custom.png",
        "--data",
        '{"title":"x"}',
        "--resume",
        "00000000-0000-4000-8000-000000000000",
        "--part-size=10",
        "--start-part",
        "1",
        "--pretty",
        "--timeout",
        "60",
        "--",
        "-weird-file.png",
      ],
      {
        uploadId: "9f52b18c-6e24-4a51-9b30-2c4d6f8e1a05",
        partSize: 5242880,
        startPart: 2,
      },
    );

    expect(result).toEqual([
      "media",
      "upload",
      "--pretty",
      "--timeout",
      "60",
      "--resume",
      "9f52b18c-6e24-4a51-9b30-2c4d6f8e1a05",
      "--part-size",
      "5242880",
      "--start-part",
      "2",
      "--",
      "-weird-file.png",
    ]);
  });

  test("distinguishes -- passed as an option value from the real argument delimiter", () => {
    const result = buildMediaUploadResumeArgv(
      [
        "media",
        "upload",
        "./asset.bin",
        "--title",
        "--",
        "--file-name",
        "named.bin",
        "--fields",
        "id,changed",
      ],
      {
        uploadId: UPLOAD_ID,
        partSize: 10,
        startPart: 2,
      },
    );

    expect(result).toEqual([
      "media",
      "upload",
      "./asset.bin",
      "--fields",
      "id,changed",
      "--resume",
      UPLOAD_ID,
      "--part-size",
      "10",
      "--start-part",
      "2",
    ]);
  });
});

describe("buildMediaUploadFreshArgv", () => {
  test("strips only resume flags while preserving metadata options, global options, and real -- tail", () => {
    const result = buildMediaUploadFreshArgv([
      "media",
      "upload",
      "--title",
      "Architecture diagram",
      "--collection=f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01",
      "--collection",
      "a17f3a74-1c5e-4e43-8a7f-f0c7d0f13c02",
      "--file-type",
      "image/png",
      "--file-name=custom.png",
      "--resume",
      UPLOAD_ID,
      "--part-size=10",
      "--start-part",
      "2",
      "--pretty",
      "--timeout",
      "60",
      "--",
      "-weird-file.png",
    ]);

    expect(result).toEqual([
      "media",
      "upload",
      "--title",
      "Architecture diagram",
      "--collection=f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01",
      "--collection",
      "a17f3a74-1c5e-4e43-8a7f-f0c7d0f13c02",
      "--file-type",
      "image/png",
      "--file-name=custom.png",
      "--pretty",
      "--timeout",
      "60",
      "--",
      "-weird-file.png",
    ]);
  });

  test("inserts -- before a dash-prefixed positional file path without trapping trailing flags", () => {
    const result = buildMediaUploadFreshArgv(
      ["media", "upload", "-weird.png", "--title", "Dash"],
      "-weird.png",
    );

    expect(result).toEqual(["media", "upload", "--title", "Dash", "--", "-weird.png"]);
  });

  test("preserves -- when passed as an option value and still honors a subsequent real -- delimiter", () => {
    const result = buildMediaUploadFreshArgv([
      "media",
      "upload",
      "--title",
      "--",
      "--file-name",
      "--",
      "--resume",
      UPLOAD_ID,
      "--part-size",
      "10",
      "--start-part",
      "2",
      "--",
      "-asset.bin",
    ]);

    expect(result).toEqual([
      "media",
      "upload",
      "--title",
      "--",
      "--file-name",
      "--",
      "--",
      "-asset.bin",
    ]);
  });
});

describe("readFilePart", () => {
  test("reads 10/10/5 byte slices for a 25-byte file and handles single small files without false truncation", async () => {
    const dir = await makeTempDir();
    const multiPath = join(dir, "multi.bin");
    const payload = Uint8Array.from({ length: 25 }, (_, i) => i);
    await writeFile(multiPath, payload);

    const handle = await open(multiPath, "r");
    try {
      const partSize = 10;
      const part1 = await readFilePart(handle, 0, Math.min(partSize, 25 - 0), multiPath);
      const part2 = await readFilePart(handle, 10, Math.min(partSize, 25 - 10), multiPath);
      const part3 = await readFilePart(handle, 20, Math.min(partSize, 25 - 20), multiPath);

      expect(part1.byteLength).toBe(10);
      expect(part2.byteLength).toBe(10);
      expect(part3.byteLength).toBe(5);
      expect(new Uint8Array([...part1, ...part2, ...part3])).toEqual(payload);
    } finally {
      await handle.close();
    }

    const smallPath = join(dir, "small.bin");
    const smallPayload = new Uint8Array([9, 8, 7]);
    await writeFile(smallPath, smallPayload);
    const smallHandle = await open(smallPath, "r");
    try {
      const onlyPart = await readFilePart(smallHandle, 0, Math.min(5242880, 3), smallPath);
      expect(onlyPart).toEqual(smallPayload);
    } finally {
      await smallHandle.close();
    }
  });

  test("fails with invalid_input when file shrinks before expectedLength bytes are read", async () => {
    const dir = await makeTempDir();
    const filePath = join(dir, "shrinking.bin");
    await writeFile(filePath, new Uint8Array(20));

    const handle = await open(filePath, "r");
    try {
      await truncate(filePath, 4);
      let caught: unknown;
      try {
        await readFilePart(handle, 0, 10, filePath);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(CliError);
      const cliError = caught as CliError;
      expect(cliError.code).toBe("invalid_input");
      expect(cliError.exitCode).toBe(ExitCode.Usage);
      expect(cliError.retryable).toBeFalse();
    } finally {
      await handle.close();
    }
  });
});

describe("media commands (in-process)", () => {
  test("media upload covers single/multi-part, flags, --data, --pretty, --dry-run, and local validation", async () => {
    const server = startServer({ mediaUpload: { partSize: 10 } });
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };
    const dir = await makeTempDir();
    const filePath = join(dir, "diagram.png");
    const emptyPath = join(dir, "empty.bin");
    const payload = Uint8Array.from({ length: 25 }, (_, i) => i + 1);
    await writeFile(filePath, payload);
    await writeFile(emptyPath, new Uint8Array());

    // Multi-part upload with metadata flags and --pretty
    const uploadCtx = createInProcessRuntime(env);
    expect(
      await runCli(
        [
          "media",
          "upload",
          filePath,
          "--title",
          "Diagram",
          "--collection",
          COLLECTION_ID,
          "--file-type",
          "image/png",
          "--file-name",
          "diagram.png",
          "--pretty",
        ],
        uploadCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(uploadCtx.stdout()).toContain("Uploaded media object");
    expect(server.mediaUploads.get(UPLOAD_ID)?.assembledBytes).toEqual(payload);

    // Upload with --data init metadata
    const dataCtx = createInProcessRuntime(env);
    expect(
      await runCli(
        [
          "media",
          "upload",
          filePath,
          "--data",
          JSON.stringify({ title: "Via Data", collections: [COLLECTION_ID] }),
        ],
        dataCtx.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(dataCtx.stdout()).changed).toBeTrue();

    // Offline --dry-run (fresh, resume part, resume complete)
    const dryFresh = createInProcessRuntime({ CAPACITIES_API_URL: server.url });
    expect(await runCli(["media", "upload", filePath, "--dry-run"], dryFresh.runtime)).toBe(
      ExitCode.Success,
    );
    expect(JSON.parse(dryFresh.stdout()).dryRun).toBeTrue();

    const dryResume = createInProcessRuntime({ CAPACITIES_API_URL: server.url });
    expect(
      await runCli(
        [
          "media",
          "upload",
          filePath,
          "--resume",
          UPLOAD_ID,
          "--part-size",
          "10",
          "--start-part",
          "2",
          "--dry-run",
        ],
        dryResume.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(dryResume.stdout()).request.body).toEqual({
      contentType: "application/octet-stream",
      byteLength: 10,
    });

    const dryComplete = createInProcessRuntime({ CAPACITIES_API_URL: server.url });
    expect(
      await runCli(
        [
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
        dryComplete.runtime,
      ),
    ).toBe(ExitCode.Success);
    expect(JSON.parse(dryComplete.stdout()).request.url).toContain("/object/media/upload/complete");

    // Local validation & conflict errors
    const invalidCases: Array<readonly string[]> = [
      ["media", "upload", "-"],
      ["media", "upload", join(dir, "missing.png")],
      ["media", "upload", dir],
      ["media", "upload", emptyPath],
      ["media", "upload", filePath, "--data", '{"fileSize":10}'],
      ["media", "upload", filePath, "--data", JSON.stringify({ resume: UPLOAD_ID })],
      ["media", "upload", filePath, "--data", '{"partSize":10}'],
      ["media", "upload", filePath, "--data", '{"startPart":1}'],
      ["media", "upload", filePath, "--collection", COLLECTION_ID, "--data", '{"collections":[]}'],
      ["media", "upload", filePath, "--resume", UPLOAD_ID],
      ["media", "upload", filePath, "--part-size", "10", "--start-part", "1"],
      [
        "media",
        "upload",
        filePath,
        "--resume",
        UPLOAD_ID,
        "--part-size",
        "10",
        "--start-part",
        "1",
        "--title",
        "Conflict",
      ],
      [
        "media",
        "upload",
        filePath,
        "--resume",
        UPLOAD_ID,
        "--part-size",
        "10",
        "--start-part",
        "1",
        "--data",
        "{}",
      ],
      [
        "media",
        "upload",
        filePath,
        "--resume",
        UPLOAD_ID,
        "--part-size",
        "10",
        "--start-part",
        "5",
      ],
    ];
    for (const argv of invalidCases) {
      const ctx = createInProcessRuntime(env);
      expect(await runCli(argv, ctx.runtime)).toBe(ExitCode.Usage);
      expect(ctx.stdout()).toBe("");
    }
  });

  test("media upload handles auto-abort, abort-failure warning, retryable resume (429/503/timeout), --resume 400/404, and malformed init/part", async () => {
    const dir = await makeTempDir();
    const filePath = join(dir, "asset.bin");
    const payload = Uint8Array.from({ length: 15 }, (_, i) => i + 5);
    await writeFile(filePath, payload);

    // Non-retryable part failure -> clean abort
    const abortServer = startServer({
      mediaUpload: {
        partSize: 10,
        failRules: [{ on: 2, status: 400, code: "cap_invalid_input" }],
      },
    });
    const abortCtx = createInProcessRuntime({
      CAPACITIES_API_URL: abortServer.url,
      CAPACITIES_API_TOKEN: abortServer.validToken,
    });
    expect(await runCli(["media", "upload", filePath], abortCtx.runtime)).toBe(ExitCode.Usage);
    expect(JSON.parse(abortCtx.stderr()).error.details.aborted).toBeTrue();

    // Non-retryable failure + abort failure -> warning + aborted: false
    const warnServer = startServer({
      mediaUpload: {
        partSize: 10,
        failRules: [
          { on: 2, status: 400, code: "cap_invalid_input" },
          { on: "abort", status: 500, code: "cap_server_error" },
        ],
      },
    });
    const warnCtx = createInProcessRuntime({
      CAPACITIES_API_URL: warnServer.url,
      CAPACITIES_API_TOKEN: warnServer.validToken,
    });
    expect(await runCli(["media", "upload", filePath], warnCtx.runtime)).toBe(ExitCode.Usage);
    expect(warnCtx.stderr()).toContain("media_upload_abort_failed");

    // Non-retryable failure at /complete on a fresh upload still provides object get lookup nextStep
    const completeFailServer = startServer({
      mediaUpload: {
        partSize: 10,
        failRules: [{ on: "complete", status: 400, code: "cap_invalid_input" }],
      },
    });
    const completeFailCtx = createInProcessRuntime({
      CAPACITIES_API_URL: completeFailServer.url,
      CAPACITIES_API_TOKEN: completeFailServer.validToken,
    });
    expect(await runCli(["media", "upload", filePath], completeFailCtx.runtime)).toBe(
      ExitCode.Usage,
    );
    const completeFailErr = JSON.parse(completeFailCtx.stderr()).error;
    expect(completeFailErr.details.uploadId).toBe(UPLOAD_ID);
    expect(completeFailErr.details.aborted).toBeTrue();
    expect(
      completeFailErr.nextSteps.some((step: { command: string }) =>
        step.command.includes(`object get ${UPLOAD_ID}`),
      ),
    ).toBeTrue();

    // Retryable 429 on part 2, then 503 on complete (with object get nextStep), then final resume success
    const resumeServer = startServer({
      mediaUpload: {
        partSize: 10,
        failRules: [
          { on: 2, status: 429, code: "cap_rate_limit_exceeded", resetSeconds: 15, times: 1 },
          { on: "complete", status: 503, code: "cap_service_unavailable", times: 1 },
        ],
      },
    });
    const resumeEnv = {
      CAPACITIES_API_URL: resumeServer.url,
      CAPACITIES_API_TOKEN: resumeServer.validToken,
    };

    const run1 = createInProcessRuntime(resumeEnv);
    expect(await runCli(["media", "upload", filePath], run1.runtime)).toBe(ExitCode.RateLimited);
    const err1 = JSON.parse(run1.stderr()).error;
    expect(err1.details.nextPartNumber).toBe(2);
    expect(err1.details.retryAfterSeconds).toBe(15);
    expect(err1.details.fileSize).toBe(15);

    const run2 = createInProcessRuntime(resumeEnv);
    expect(await runCli((err1.details.argv as string[]).slice(1), run2.runtime)).toBe(
      ExitCode.Server,
    );
    const err2 = JSON.parse(run2.stderr()).error;
    expect(err2.details.nextPartNumber).toBeNull();
    expect(err2.details.expiresAt).toBeUndefined();
    expect(
      err2.nextSteps.some((step: { command: string }) =>
        step.command.includes(`object get ${UPLOAD_ID}`),
      ),
    ).toBeTrue();

    const run3 = createInProcessRuntime(resumeEnv);
    expect(await runCli((err2.details.argv as string[]).slice(1), run3.runtime)).toBe(
      ExitCode.Success,
    );
    expect(JSON.parse(run3.stdout()).changed).toBeTrue();

    // 429 whose wait outlasts the upload session expiry advises starting a fresh upload (preserving
    // original metadata options and matching details.argv to the first recommended nextStep)
    const shortExpiresAt = new Date(Date.now() + 5_000).toISOString();
    const expiredWaitPartServer = startServer({
      mediaUpload: {
        partSize: 10,
        expiresAt: shortExpiresAt,
        failRules: [{ on: 2, status: 429, code: "cap_rate_limit_exceeded", resetSeconds: 60 }],
      },
    });
    const expiredWaitPartCtx = createInProcessRuntime({
      CAPACITIES_API_URL: expiredWaitPartServer.url,
      CAPACITIES_API_TOKEN: expiredWaitPartServer.validToken,
    });
    const expiredUploadArgv = [
      "media",
      "upload",
      filePath,
      "--title",
      "Retained Title",
      "--collection",
      COLLECTION_ID,
      "--file-name",
      "retained.bin",
      "--file-type",
      "application/octet-stream",
    ];
    expect(await runCli(expiredUploadArgv, expiredWaitPartCtx.runtime)).toBe(ExitCode.RateLimited);
    const expiredWaitPartErr = JSON.parse(expiredWaitPartCtx.stderr()).error;
    expect(expiredWaitPartErr.details.retryAfterSeconds).toBe(60);
    expect(expiredWaitPartErr.details.expiresAt).toBe(shortExpiresAt);
    expect(expiredWaitPartErr.details.argv).toEqual(["capacities", ...expiredUploadArgv]);
    expect(expiredWaitPartErr.hint).toContain("Start a fresh upload instead of resuming");
    expect(expiredWaitPartErr.nextSteps).toHaveLength(1);
    expect(expiredWaitPartErr.nextSteps[0].command).toContain("media upload");
    expect(expiredWaitPartErr.nextSteps[0].command).toContain("--title");
    expect(expiredWaitPartErr.nextSteps[0].command).toContain("Retained Title");
    expect(expiredWaitPartErr.nextSteps[0].command).toContain(`--collection ${COLLECTION_ID}`);
    expect(expiredWaitPartErr.nextSteps[0].command).toContain("--file-name retained.bin");
    expect(expiredWaitPartErr.nextSteps[0].command).toContain(
      "--file-type application/octet-stream",
    );
    expect(expiredWaitPartErr.nextSteps[0].command).not.toContain("--resume");

    // Re-running details.argv starts a fresh upload that carries all original metadata options
    const retryFreshServer = startServer({ mediaUpload: { partSize: 10 } });
    const retryFreshCtx = createInProcessRuntime({
      CAPACITIES_API_URL: retryFreshServer.url,
      CAPACITIES_API_TOKEN: retryFreshServer.validToken,
    });
    expect(
      await runCli((expiredWaitPartErr.details.argv as string[]).slice(1), retryFreshCtx.runtime),
    ).toBe(ExitCode.Success);
    const retryFreshInit = JSON.parse(retryFreshServer.requests[0]?.body ?? "{}");
    expect(retryFreshInit).toEqual({
      fileName: "retained.bin",
      fileSize: 15,
      fileType: "application/octet-stream",
      title: "Retained Title",
      collections: [COLLECTION_ID],
    });

    const expiredWaitCompleteServer = startServer({
      mediaUpload: {
        partSize: 10,
        expiresAt: shortExpiresAt,
        failRules: [
          { on: "complete", status: 429, code: "cap_rate_limit_exceeded", resetSeconds: 60 },
        ],
      },
    });
    const expiredWaitCompleteCtx = createInProcessRuntime({
      CAPACITIES_API_URL: expiredWaitCompleteServer.url,
      CAPACITIES_API_TOKEN: expiredWaitCompleteServer.validToken,
    });
    expect(await runCli(expiredUploadArgv, expiredWaitCompleteCtx.runtime)).toBe(
      ExitCode.RateLimited,
    );
    const expiredWaitCompleteErr = JSON.parse(expiredWaitCompleteCtx.stderr()).error;
    expect(expiredWaitCompleteErr.details.argv).toEqual(["capacities", "object", "get", UPLOAD_ID]);
    expect(expiredWaitCompleteErr.hint).toContain(`capacities object get ${UPLOAD_ID}`);
    expect(expiredWaitCompleteErr.nextSteps).toHaveLength(2);
    expect(expiredWaitCompleteErr.nextSteps[0].command).toBe(`capacities object get ${UPLOAD_ID}`);
    expect(expiredWaitCompleteErr.nextSteps[1].command).toContain("media upload");
    expect(expiredWaitCompleteErr.nextSteps[1].command).toContain("--title");
    expect(expiredWaitCompleteErr.nextSteps[1].command).toContain("Retained Title");
    expect(expiredWaitCompleteErr.nextSteps[1].command).toContain(`--collection ${COLLECTION_ID}`);
    expect(expiredWaitCompleteErr.nextSteps[1].command).not.toContain("--resume");

    // Mid-upload timeout on part 2 only (via injected fetch so init and part 1 cannot flake)
    const timeoutServer = startServer({ mediaUpload: { partSize: 10 } });
    const part2TimeoutFetch: Runtime["fetch"] = async (input, init) => {
      const requestUrl =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (requestUrl.includes("/object/media/upload/part") && requestUrl.includes("partNumber=2")) {
        const timeoutErr = new Error("Simulated part 2 timeout");
        timeoutErr.name = "TimeoutError";
        throw timeoutErr;
      }
      return fetch(input, init);
    };
    const timeoutCtx = createInProcessRuntime(
      {
        CAPACITIES_API_URL: timeoutServer.url,
        CAPACITIES_API_TOKEN: timeoutServer.validToken,
      },
      part2TimeoutFetch,
    );
    expect(await runCli(["media", "upload", filePath], timeoutCtx.runtime)).toBe(ExitCode.Network);
    const timeoutErr = JSON.parse(timeoutCtx.stderr()).error;
    expect(timeoutErr.code).toBe("timeout");
    expect(timeoutErr.retryable).toBeTrue();
    expect(timeoutErr.details.uploadId).toBe(UPLOAD_ID);
    expect(timeoutErr.details.nextPartNumber).toBe(2);
    expect(timeoutServer.mediaUploads.get(UPLOAD_ID)?.parts.has(1)).toBeTrue();
    expect(
      timeoutServer.requests.some((r) => r.pathname === "/object/media/upload/abort"),
    ).toBeFalse();

    // Non-retryable 404 and 400 on --resume do NOT auto-abort
    const expiredServer = startServer();
    const expiredCtx = createInProcessRuntime({
      CAPACITIES_API_URL: expiredServer.url,
      CAPACITIES_API_TOKEN: expiredServer.validToken,
    });
    expect(
      await runCli(
        [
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
        expiredCtx.runtime,
      ),
    ).toBe(ExitCode.NotFound);
    const expiredErr = JSON.parse(expiredCtx.stderr()).error;
    expect(expiredErr.details.aborted).toBeFalse();
    expect(
      expiredErr.nextSteps.some((step: { command: string }) =>
        step.command.includes(`object get ${UPLOAD_ID}`),
      ),
    ).toBeTrue();
    expect(
      expiredServer.requests.some((r) => r.pathname === "/object/media/upload/abort"),
    ).toBeFalse();

    const resumeBadPartServer = startServer({
      mediaUpload: {
        partSize: 10,
        failRules: [{ on: 2, status: 400, code: "cap_invalid_input" }],
      },
    });
    const resumeBadPartCtx = createInProcessRuntime({
      CAPACITIES_API_URL: resumeBadPartServer.url,
      CAPACITIES_API_TOKEN: resumeBadPartServer.validToken,
    });
    expect(
      await runCli(
        [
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
        resumeBadPartCtx.runtime,
      ),
    ).toBe(ExitCode.Usage);
    expect(JSON.parse(resumeBadPartCtx.stderr()).error.details.aborted).toBeFalse();
    expect(
      resumeBadPartServer.requests.some((r) => r.pathname === "/object/media/upload/abort"),
    ).toBeFalse();

    // Malformed init response fails closed and preserves recovery when abort fails
    const badInitServer = startServer({
      mediaUpload: {
        initResponseOverride: {
          ...MEDIA_UPLOAD_INIT_FIXTURE,
          fileSize: 999,
          partSize: 10,
          partCount: 2,
        },
        failRules: [{ on: "abort", status: 500, code: "cap_server_error" }],
      },
    });
    const badInitCtx = createInProcessRuntime({
      CAPACITIES_API_URL: badInitServer.url,
      CAPACITIES_API_TOKEN: badInitServer.validToken,
    });
    expect(await runCli(["media", "upload", filePath], badInitCtx.runtime)).toBe(ExitCode.General);
    const badInitLines = badInitCtx
      .stderr()
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(badInitLines[0].warning.code).toBe("media_upload_abort_failed");
    expect(badInitLines[1].error.code).toBe("api_error");
    expect(badInitLines[1].error.details.uploadId).toBe(UPLOAD_ID);
    expect(badInitLines[1].error.details.aborted).toBeFalse();
    expect(
      badInitLines[1].error.nextSteps.some((step: { command: string }) =>
        step.command.includes(`media abort ${UPLOAD_ID}`),
      ),
    ).toBeTrue();

    // Part response { number, size } mismatch fails closed and auto-aborts on fresh upload
    const badPartServer = startServer({
      mediaUpload: {
        partSize: 10,
        partResponseOverride: { number: 1, size: 999 },
      },
    });
    const badPartCtx = createInProcessRuntime({
      CAPACITIES_API_URL: badPartServer.url,
      CAPACITIES_API_TOKEN: badPartServer.validToken,
    });
    expect(await runCli(["media", "upload", filePath], badPartCtx.runtime)).toBe(ExitCode.General);
    const badPartErr = JSON.parse(badPartCtx.stderr()).error;
    expect(badPartErr.code).toBe("api_error");
    expect(badPartErr.details.aborted).toBeTrue();
    expect(badPartServer.mediaUploads.get(UPLOAD_ID)?.status).toBe("aborted");
  });

  test("media abort executes in-process with JSON, --pretty, and --dry-run", async () => {
    const server = startServer();
    const env = { CAPACITIES_API_URL: server.url, CAPACITIES_API_TOKEN: server.validToken };

    const jsonCtx = createInProcessRuntime(env);
    expect(await runCli(["media", "abort", UPLOAD_ID], jsonCtx.runtime)).toBe(ExitCode.Success);
    expect(JSON.parse(jsonCtx.stdout())).toEqual({ changed: true, id: UPLOAD_ID, aborted: true });

    const prettyCtx = createInProcessRuntime(env);
    expect(await runCli(["media", "abort", UPLOAD_ID, "--pretty"], prettyCtx.runtime)).toBe(
      ExitCode.Success,
    );
    expect(prettyCtx.stdout()).toContain("Aborted media upload");

    const dryCtx = createInProcessRuntime({ CAPACITIES_API_URL: server.url });
    expect(await runCli(["media", "abort", UPLOAD_ID, "--dry-run"], dryCtx.runtime)).toBe(
      ExitCode.Success,
    );
    expect(JSON.parse(dryCtx.stdout()).dryRun).toBeTrue();
  });
});
