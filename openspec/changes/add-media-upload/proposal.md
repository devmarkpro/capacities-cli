# Proposal

[Issue #10](https://github.com/devmarkpro/capacities-cli/issues/10) (`feat(media): add multipart media upload workflow for local files`).

## Why

`capacities-cli` supports space inspection, object CRUD, Markdown export/import, search/listing, and block operations, but agents and users still cannot upload local images, PDFs, audio, video, or other files into Capacities. Adding the `media` command group wires all four multipart media upload endpoints of the Capacities Public API (`1.0.0`) with lazy per-part binary reads, `@capacities/api` schema validation, offline dry-run support, clean abort on non-retryable fresh-upload failures, and explicit resume support on retryable mid-upload failures such as HTTP 429.

## What Changes

- Extend `CapacitiesHttpClient` (`src/api/client.ts`) to support raw `application/octet-stream` binary bodies (`binaryBody`) alongside JSON bodies while preserving `AbortSignal.timeout`, community `User-Agent`, `X-Capacities-Api-Version`, HTTPS enforcement, `RateLimit` / `Retry-After` parsing, error mapping, response schema validation, and safe `--dry-run` interception (summarizing byte length and content type rather than serializing binary bytes).
- Register all four Capacities media upload endpoints in `src/api/routes.ts`:
  - `mediaUploadInit`: `POST /object/media/upload` (`initMediaUploadResponseSchema`)
  - `mediaUploadPart`: `PUT /object/media/upload/part` (`uploadMediaPartResponseSchema`)
  - `mediaUploadComplete`: `POST /object/media/upload/complete` (`getObjectResponseSchema`)
  - `mediaUploadAbort`: `POST /object/media/upload/abort` (`undefined`, empty `200 OK`)
- Add the `media` command group (`GROUP_SUMMARIES` entry `"media"` in `src/commands/index.ts`, implemented in `src/commands/media/index.ts` and exported as `MEDIA_COMMANDS`):
  - `capacities media upload <file>`: validates local file existence, regular-file type, readability, non-zero byte size, and metadata locally; infers MIME `fileType` from extension when omitted; supports `--title`, repeatable `--collection`, `--file-type`, `--file-name`, and `--data <inline|@file|->` for optional init metadata (with strict conflict checks and `fileSize` always measured from `<file>`); orchestrates `init -> lazy per-part binary uploads -> complete` following server-returned `partSize` and `partCount`; returns the created media object with `changed: true`.
  - Failure & resume handling on `media upload`: never retries HTTP 429 automatically; on **non-retryable** mid-upload failure before completion, automatically aborts the pending upload session so orphaned uploads are not left behind; on **retryable** mid-upload failure (`rate_limited` / HTTP 429, `timeout`, `network_error`, `server_error`), leaves the pending upload resumable on the server and reports `uploadId`, `nextPartNumber`, `partSize`, `partCount`, `expiresAt`, `retryAfterSeconds` (when present), and resume `argv` in `error.details`, plus runnable resume and `capacities media abort <id>` commands in `nextSteps`. Supports resuming via `--resume <id> --part-size <bytes> --start-part <n>`.
  - Offline `--dry-run` on `media upload <file>`: validates local file existence, readability, non-zero size, and metadata (or resume parameters) and outputs the standard `DryRunResult` without requiring a token or making any network request.
  - `capacities media abort [id]`: cancels a pending multipart upload session via `POST /object/media/upload/abort` with hardened UUID validation, `--data <inline|@file|->` support, offline `--dry-run`, `effect: "write"` and `idempotent: true` (no `--yes` confirmation required since it only cancels an uncommitted expiring upload session), returning `{"changed":true,"id":"...","aborted":true}`.
- Add SDK-validated media fixtures in `test/fixtures/api.ts`, bind all four routes in `scripts/check-api-drift.ts` (`mediaUploadAbort: null`), refresh `scripts/api-sdk-baseline.json`, extend `test/e2e/fake-server.ts` with stateful multipart upload tracking and simulated mid-upload failure / 429 controls, and add subprocess e2e tests in `test/e2e/media.test.ts` and `test/e2e/discovery.test.ts`.

### Out of Scope

- Downloading or streaming remote media file attachments from existing objects (`GET /object` already returns signed `files[].url`).
- Reading binary upload payloads from standard input (`-`) or non-regular files (named pipes, sockets, directories), because `POST /object/media/upload` requires an exact upfront `fileSize` and chunked random-access slicing.
- Concurrent/parallel part uploading or client-side automatic retries/sleeping on HTTP 429.
- Persisting local upload session state files on disk (resume coordinates are returned directly in structured `error.details` and `nextSteps`).
- Changes to existing `auth`, `space`, `object`, `objects`, `blocks`, `completion`, `doctor`, `schema`, or `version` commands, or changes to `cli-output`, `cli-errors`, or `cli-discovery` specs.

## Capabilities

### New Capabilities

- `media`: Multipart local file media upload (including offline dry-run, lazy chunking, non-retryable fresh-upload auto-abort, and retryable mid-upload resume) and explicit pending upload abort through the Capacities Public API.

### Modified Capabilities

- `cli-input`: Clarify that `--dry-run` for `application/octet-stream` binary requests reports a safe metadata summary (`contentType`, `byteLength`) in `request.body` instead of raw binary bytes, and that file-backed commands like `media upload` derive `fileSize` from `<file>` rather than accepting `fileSize` in `--data`.

## Impact

- `src/api/client.ts`, `src/api/routes.ts`, `scripts/check-api-drift.ts`, `scripts/api-sdk-baseline.json`: Add raw `application/octet-stream` binary body transport, register the four media upload routes and fixture bindings, and refresh the SDK drift baseline.
- `src/commands/media/index.ts`, `src/commands/media/mime.ts` (or focused helper module), `src/commands/index.ts`: Implement and register the `media` command group, reusing shared helpers from `src/commands/object/shared.ts`, `src/core/input.ts`, and `src/core/shell-quote.ts`.
- `test/fixtures/api.ts`, `test/e2e/fake-server.ts`, `test/e2e/media.test.ts`, `test/e2e/discovery.test.ts`: Add SDK-validated fixtures, fake-server multipart upload handlers (init, binary part validation, complete, empty `200 OK` abort, failure/429 simulation), and comprehensive unit + subprocess e2e tests.
- `README.md`: Document the `media` command group in the available commands list (during implementation).
- No new runtime dependencies; all API request and response schemas come from `@capacities/api`.
