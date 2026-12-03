# Design

## Context

See `proposal.md` for motivation and scope. `capacities-cli` routes all API calls through `CapacitiesHttpClient` (`src/api/client.ts`) and `API_ROUTES` (`src/api/routes.ts`), with commands declared via `defineCommand` (`src/cli/command.ts`) and executed by `src/cli/program.ts`. Until now, every API route accepted JSON request bodies or query parameters only. The Capacities Public API (`1.0.0`, `@capacities/api`) exposes four multipart media upload routes, one of which (`PUT /object/media/upload/part`) requires raw `application/octet-stream` binary payloads and returns JSON (`{ number, size }`), while `POST /object/media/upload/abort` returns an empty `200 OK` body (`responseSchema: undefined`).

## Goals / Non-Goals

**Goals:**
- Extend `CapacitiesHttpClient` cleanly to send raw `application/octet-stream` binary payloads while preserving all shared transport invariants (HTTPS guard, `AbortSignal.timeout`, community `User-Agent`, `X-Capacities-Api-Version`, `RateLimit` / `Retry-After` parsing, error mapping, response schema validation, and dry-run interception).
- Keep `media upload` and `media abort` fully inside the shared `defineCommand` pipeline so help text, `capacities schema`, `--fields`, `--pretty`, `--data`, `--dry-run`, and JSON error envelopes stay uniform.
- Stream/slice local files lazily per part (`O(partSize)` memory) using cross-platform `node:fs/promises` file handles.
- Provide deterministic, agent-friendly failure recovery: auto-abort on non-retryable failures, preserve pending uploads with exact resume coordinates on retryable failures (`rate_limited`, `timeout`, `network_error`, `server_error`), and never auto-retry HTTP 429.

**Non-Goals:**
- Changing `Runtime` in a breaking way for unrelated tests or commands.
- Parallel/concurrent part uploads or automatic client-side retry loops.
- Writing local resume state files to disk.
- Supporting stdin (`-`) or non-regular files for binary uploads.

## Decisions

### 1. Binary transport in `CapacitiesHttpClient`
Add an optional `binaryBody?: Uint8Array` field to `RequestOptions` in `src/api/client.ts` (mutually exclusive with JSON `body`; passing both throws `internal_error` before any request).
- **Behavior**: Update `request()` body handling so `hasJsonBody` (`method !== "GET" && method !== "DELETE" && options.body !== undefined`) and `hasBinaryBody` (`method !== "GET" && method !== "DELETE" && options.binaryBody !== undefined`) are handled explicitly. When `hasBinaryBody` is true, `request()` sets `Content-Type: application/octet-stream` and sends `options.binaryBody` directly to `fetch` (without `JSON.stringify`). All headers (`Authorization`, `User-Agent`, `X-Capacities-Api-Version`, `Accept: application/json`), HTTPS enforcement, `AbortSignal.timeout`, response parsing, and `CapacitiesApiError` mapping remain shared.
- **Dry-run interception**: When `dryRun: true` and `hasBinaryBody` is true, `DryRunInterrupt` receives a safe metadata summary `{ contentType: "application/octet-stream", byteLength: options.binaryBody.byteLength }` as `request.body` rather than raw bytes, keeping dry-run stdout valid compact JSON.
- **Alternative considered**: Adding a separate `requestOctetStream()` method duplicating URL building, headers, timeout, dry-run, and error mapping. Rejected because sharing `request()` guarantees zero drift between JSON and binary transport invariants.

### 2. Lazy per-part file reading via `node:fs/promises` `stat()` + `open()`
Validate `<file>` non-blockingly with `stat(filePath)` before opening with `open(filePath, "r")` and always close the handle in a `finally` block:
- Checking `stat(filePath)` first rejects directories, sockets, devices, and POSIX FIFOs/named pipes (`!preStats.isFile()`) before `open()` can block waiting for a FIFO writer.
- Opening with `open(filePath, "r")` verifies read permissions, and re-running `handle.stat()` binds `isFile()` and exact `fileSize` to the opened descriptor to avoid TOCTOU races; close failures in validation catch paths are ignored (`handle.close().catch(() => {})`) so they cannot mask the validation error.
- Reject `filePath === "-"`, non-regular files (`!stats.isFile()`), and 0-byte files (`fileSize <= 0`) locally with `invalid_input` (exit code 2) before any API request or token lookup in `--dry-run`.
- For each part `partNumber` (`1..partCount`), compute `offset = (partNumber - 1) * partSize` and `expectedLength = Math.min(partSize, fileSize - offset)`, allocate a single `Uint8Array(expectedLength)`, and loop `handle.read(buf, bytesRead, expectedLength - bytesRead, offset + bytesRead)` until filled; if `bytesRead === 0` before `expectedLength`, throw a non-retryable `invalid_input` error (file truncated mid-upload), triggering cleanup abort on fresh uploads.
- Peak memory stays bounded to one part (`O(partSize)`), and closing in `finally` prevents descriptor leaks on Windows (where open handles lock files against deletion/rename).
- **Alternative considered**: `Bun.file(filePath).slice(start, end)`. Using `node:fs/promises` `stat()` + `open()` gives explicit control over FIFO safety, readability checks, regular-file verification, descriptor lifetime/closing on Windows, and truncation detection.

### 3. Command surface and `--data` handling
- `capacities media upload <file>`:
  - `effect: "write"`, `idempotent: false`, `acceptsData: true`, `supportsDryRun: true`.
  - Options: `--title <title>`, `--collection <id>` (repeatable, maps to `collections`), `--file-type <mime>`, `--file-name <name>`, plus resume options `--resume <id>`, `--part-size <bytes>`, `--start-part <n>`.
  - `normalizeInput` enforces:
    - Rejecting `fileSize` and CLI-only resume keys (`resume`, `partSize`, `startPart`) directly on the parsed `--data` object with `usage_error` before `mergeBody` / Zod validation (since `fileSize` is always measured from `<file>` and `--data` is strictly for `POST /object/media/upload` metadata).
    - Standard `mergeBody` conflict checks between `--data` and convenience flags (`--title`, `--collection`, `--file-type`, `--file-name`).
    - Rejecting any combination of `--resume` with init metadata flags or `--data` with `usage_error`.
    - Requiring `--resume`, `--part-size`, and `--start-part` as an all-or-nothing group (`usage_error` if partially specified), also enforced defensively in `mediaUploadInputSchema.superRefine(...)` so `run()` never relies on unsafe casts.
  - `input` Zod schema validates `file` (non-empty string), hardened UUIDs for `collections[]` and `resume`, `initMediaUploadBodySchema` constraints for `fileName`/`fileType`/`title`, and positive integers (`>= 1`) for `partSize`/`startPart`.
  - MIME inference (`src/commands/media/mime.ts`): maps common lowercased file extensions (`.png`, `.jpg`/`.jpeg`, `.webp`, `.gif`, `.svg`, `.avif`, `.heic`, `.pdf`, `.mp3`, `.wav`, `.ogg`, `.m4a`, `.flac`, `.mp4`, `.webm`, `.mov`, `.mkv`, `.txt`, `.md`, `.csv`, `.json`, `.zip`, Office/EPUB formats, etc.) to standard MIME types using `path.extname(fileName)`. Unknown extensions leave `fileType` undefined so the Capacities API infers from `fileName`.
  - Default `fileName`: `path.basename(filePath)` via `node:path` (native OS path convention).
- `capacities media abort [id]`:
  - `effect: "write"`, `idempotent: true`, `acceptsData: true`, `supportsDryRun: true`.
  - Uses `abortMediaUploadBodySchema` with hardened `uuidIdentifierSchema`, calls `API_ROUTES.mediaUploadAbort` (`responseSchema: undefined`), and returns `{"changed":true,"id":input.id,"aborted":true}` on HTTP 200 OK (consistent with `object delete` and `blocks daily-note-append`; the API returns an empty `200 OK` without distinguishing already-aborted sessions, while absent/expired sessions return HTTP 404 -> `not_found`).
  - Declared `write` (not `destructive`) because it cancels an uncommitted, temporary expiring upload session and serves as an automated cleanup step for agents.

### 4. Failure, auto-abort, and resume orchestration
- After `POST /object/media/upload` returns, validate the response explicitly with `initMediaUploadResponseSchema.safeParse(...)`, confirm `init.fileSize === fileSize`, AND verify chunk geometry:
  - `init.partCount === Math.ceil(fileSize / init.partSize)` (equivalently `init.partSize * (init.partCount - 1) < fileSize && fileSize <= init.partSize * init.partCount`), guaranteeing every part including the final partial part is non-empty and covers the exact file size.
  - If schema validation, `fileSize`, or geometry fails, fail closed with `api_error` (exit code 1), attempting abort if a valid UUID `id` was present.
- After each `PUT /object/media/upload/part`, validate the response with `uploadMediaPartResponseSchema.safeParse(...)` and confirm `number === partNumber` and `size === expectedLength`; a mismatch fails closed with non-retryable `api_error` (triggering auto-abort on fresh uploads).
- Track `uploadId`, `partSize`, `partCount`, `expiresAt`, `isResume`, and `currentPartNumber` (`1..partCount`, or `null` during `/complete`).
- On error after init (or during `--resume`):
  - **Retryable error** (`error instanceof CliError && error.retryable === true`, i.e., `rate_limited`, `timeout`, `network_error`, `server_error`):
    - Do **not** abort the pending session and do **not** retry.
    - Build exact resume argv via a helper modeled on `buildArgvWithCursor` in `src/core/pagination.ts` (stripping any prior `--resume`/`--part-size`/`--start-part` and init metadata flags/data, appending `--resume <uploadId> --part-size <partSize> --start-part <resumeStartPart>` where `resumeStartPart = currentPartNumber ?? (partCount + 1)`).
    - Re-throw a `CliError` with the same `error.code`, preserving original `details` (including `apiCode`, `status`, `retryAfterSeconds`, `limit`, `remaining`) plus `uploadId`, `nextPartNumber: currentPartNumber`, `partSize`, `partCount`, `fileSize`, `...(expiresAt !== undefined && { expiresAt })`, `argv: ["capacities", ...resumeArgv]`, and `shell`, with `nextSteps` offering the formatted resume command, `capacities object get <uploadId>` when failing at `/complete` (in case completion already succeeded before a timeout/5xx), and `capacities media abort <uploadId>`.
  - **Non-retryable error on a fresh upload** (`!isResume` and `error.retryable === false`, or unexpected non-`CliError` converted via `toCliError`):
    - Attempt best-effort `POST /object/media/upload/abort` with `{ id: uploadId }`.
    - If abort succeeds, re-throw the original `CliError` enriched with `details.uploadId` and `details.aborted: true`.
    - If abort fails, emit `context.output.warning({ code: "media_upload_abort_failed", message: ... })` and re-throw the original `CliError` enriched with `details.uploadId`, `details.aborted: false`, and `nextSteps` including `capacities media abort <uploadId>`.
  - **Non-retryable error on a resumed upload** (`isResume` and `error.retryable === false`):
    - Do **not** auto-abort the existing pending session (so a mistyped `--part-size`/`--start-part` cannot destroy a valid session, and an expired 404 session does not trigger a redundant failing abort).
    - If `code === "not_found"`, hint that the session may have expired or already completed and include `capacities object get <uploadId>` and a fresh `capacities media upload <file>` in `nextSteps`; otherwise report `details.aborted: false` and include `capacities media abort <uploadId>` in `nextSteps`.
- **Resume execution** (`--resume <id> --part-size <bytes> --start-part <n>`):
  - Compute `partCount = Math.ceil(fileSize / partSize)`.
  - Validate `startPart <= partCount + 1`; if out of range, fail locally with `invalid_input` (exit code 2) before any network call.
  - Skip `POST /object/media/upload`, upload parts `startPart..partCount` (0 parts when `startPart === partCount + 1`), then call `POST /object/media/upload/complete`.
  - Note: on `--resume`, `expiresAt` is not known locally (the API has no session-inspection GET endpoint), so if a resumed upload hits another retryable failure, `expiresAt` is omitted from `error.details` while `uploadId`, `nextPartNumber`, `partSize`, `partCount`, `argv`, and `nextSteps` are all preserved.

### 5. Security, redaction, and cross-platform considerations
- **Secret redaction**: API tokens are registered with `context.output.registerSecret(token)` (via `createApiClient`), never written to stdout/stderr, and `Authorization` is redacted in all `DryRunResult` payloads (both JSON init/complete/abort and binary part previews).
- **Identifier hardening**: All UUIDs (`--collection`, `--resume`, `media abort [id]`) pass through `identifier(z.uuid())` (`uuidIdentifierSchema`) to block control characters, whitespace, `?`, `#`, `%`, `/`, `\`, and `..`.
- **Cross-platform paths & quoting**:
  - `path.basename` / `path.extname` follow the host OS's native path convention (POSIX `/` on macOS/Linux, `\` and `/` on Windows); `<file>` paths are never interpolated into URLs (only `fileName` goes into the JSON init body).
  - Resume `nextSteps` commands use `formatShellCommand` from `src/core/shell-quote.ts` (POSIX single-quoting on macOS/Linux, PowerShell quoting on Windows), and `details.argv` provides exact unescaped argv for programmatic agents.
  - File handles are always closed in `finally` to avoid Windows file locking issues.
- **No departures from shared pipeline**: Both commands use `defineCommand`, `CapacitiesHttpClient`, `createApiClient`, and `DryRunInterrupt` with zero pipeline bypasses (`media upload` also reuses `attachChangedFlag` and `renderObjectText` from `src/commands/object/shared.ts`).

### 6. Fake server and API drift alignment
- Register `mediaUploadInit`, `mediaUploadPart`, `mediaUploadComplete`, and `mediaUploadAbort` in `src/api/routes.ts` and `FIXTURE_BINDINGS` in `scripts/check-api-drift.ts` (`mediaUploadAbort: null`), and refresh `scripts/api-sdk-baseline.json`.
- Extend `test/e2e/fake-server.ts` to record binary bodies (length and bytes) on `PUT /object/media/upload/part`, track active pending uploads in memory (`Map<string, ...>`), assemble uploaded parts on `POST /object/media/upload/complete`, handle empty `200 OK` on `POST /object/media/upload/abort`, and support configurable `mediaUpload` options (custom `partSize`, failure injection on a specific part or on `/complete` with HTTP 429 / 400 / 503, and optional abort failure simulation).

## Risks / Trade-offs

- **No server-side upload status endpoint (`GET /object/media/upload`)** → Resuming requires passing `--part-size` and `--start-part` alongside `--resume <id>`. Mitigated by emitting the exact ready-to-run resume command in `error.nextSteps` and `error.details.argv`.
- **File modified between initial upload and `--resume`** → Callers must provide the byte-identical file when resuming. Size changes or truncation are caught via `startPart <= Math.ceil(fileSize / partSize) + 1`, mid-read truncation checks, `details.fileSize`, and server-side size/part checks; same-size in-place edits cannot be detected without hashing (checksum flags are out of scope).
- **Timeout per HTTP request vs total upload duration** → `--timeout` applies per individual HTTP request (`init`, each `PUT` part, `complete`, `abort`), not across the entire multi-part upload, so large multi-part files do not prematurely time out while actively making progress.
- **Empty-200 abort idempotency** → Calling `media abort` on an already-aborted or expired upload may return HTTP 404 from the live API, which maps cleanly to `not_found` (exit code 4).
