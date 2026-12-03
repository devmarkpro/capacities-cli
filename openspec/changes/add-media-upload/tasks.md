# Tasks

## 1. Binary Transport, Routes, Fixtures, and Fake Server

- [x] 1.1 Extend `CapacitiesHttpClient` (`src/api/client.ts`) with `binaryBody?: Uint8Array` support sending `Content-Type: application/octet-stream` while preserving `AbortSignal.timeout`, community `User-Agent`, `X-Capacities-Api-Version`, HTTPS guard, `RateLimit` / `Retry-After` parsing, error mapping, response schema validation, mutual exclusion with JSON `body`, and safe dry-run metadata summaries; add unit tests in `src/api/client.test.ts` and verify `bun test src/api/client.test.ts` passes.
- [x] 1.2 Register `mediaUploadInit` (`POST /object/media/upload`), `mediaUploadPart` (`PUT /object/media/upload/part`), `mediaUploadComplete` (`POST /object/media/upload/complete`), and `mediaUploadAbort` (`POST /object/media/upload/abort`, `responseSchema: undefined`) in `src/api/routes.ts`, add SDK-validated fixtures in `test/fixtures/api.ts`, bind all four routes in `scripts/check-api-drift.ts` (`mediaUploadAbort: null`), refresh `scripts/api-sdk-baseline.json`, and verify `bun run scripts/check-api-drift.ts` passes.
- [x] 1.3 Extend `test/e2e/fake-server.ts` to record binary request bodies (`Uint8Array` / byte length) and handle stateful multipart upload sessions (init with configurable `partSize`, binary part upload validation, complete reassembly, empty `200 OK` abort, and simulated mid-upload 429/400/503/abort failures); verify `bun run test:e2e` passes without regressions.

## 2. Media Commands and Discovery

- [x] 2.1 Implement MIME inference helper (`src/commands/media/mime.ts`), lazy chunked file reader (`node:fs/promises` `open()` with `O(partSize)` memory, regular-file/readability/non-zero size checks, and `finally` close), and `capacities media upload <file>` in `src/commands/media/index.ts` (including `--title`, repeatable `--collection`, `--file-type`, `--file-name`, `--data <inline|@file|->` metadata merging with conflict and `fileSize` guards, offline `--dry-run`, non-retryable auto-abort with warning fallback, and retryable mid-upload resume via `--resume`, `--part-size`, `--start-part`), plus unit tests for MIME inference and resume argv building and subprocess e2e tests in `test/e2e/media.test.ts` asserting stdout, stderr, and exit codes for single-part upload, multi-part upload, metadata flags/`--data`, missing/empty/directory/`-` file errors, non-retryable failure auto-abort (and abort failure warning), mid-upload HTTP 429 and 5xx resume recovery (both part-level and complete-level), `--dry-run` (normal and resume), `--pretty`, and `--fields`; verify `bun test src/commands/media test/e2e/media.test.ts` passes.
- [x] 2.2 Implement `capacities media abort [id]` (`effect: "write"`, `idempotent: true`, positional `[id]` or `--data`, UUID identifier hardening, offline `--dry-run`, empty `200 OK` handling) in `src/commands/media/index.ts`, register `MEDIA_COMMANDS` and the `media` entry in `GROUP_SUMMARIES` in `src/commands/index.ts`, update `README.md` with the `media` commands, update `test/e2e/discovery.test.ts`, and add subprocess e2e tests in `test/e2e/media.test.ts` asserting stdout, stderr, and exit codes for `media abort` (positional, `--data`, conflict, `--dry-run`, invalid UUID, `--pretty`, `--fields`, HTTP 404/401/429 without token leaks or retries); verify `bun test test/e2e/media.test.ts test/e2e/discovery.test.ts src/commands/registry.test.ts` passes.

## 3. Full Verification and Pre-PR Review

- [x] 3.1 Run `bun run check`, `bun run test:coverage && bun run check:coverage`, `bun run test:binary`, and `bun run dev -- schema media upload` / `bun run dev -- schema media abort` and confirm all checks, coverage (>=90%), binary e2e tests, and strict OpenSpec validation pass.
- [x] 3.2 Run the read-only `pr-reviewer` subagent (`.agents/review-guidelines.md`) against the branch diff and Issue #10, resolve all blocking and medium findings, and re-run `bun run check` and `bun run test:binary`.

## Workflow follow-up

- Open a pull request referencing `Closes #10` after all checks and `pr-reviewer` pass.
- Archive `add-media-upload` (`openspec archive add-media-upload --yes`) only after the pull request is merged into `main`, then verify `bun run check:specs` passes.
