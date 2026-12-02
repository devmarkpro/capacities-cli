# Proposal

GitHub Issue: Issue #7

## Why

Agents and users currently have no way to find or browse objects in a Capacities space from the CLI; they can only inspect space metadata and structures.
Adding object search and the four paginated listing endpoints unlocks object discovery and establishes the shared cursor-pagination, NDJSON streaming, and paginated `--fields` projection infrastructure that subsequent API commands rely on.

## What Changes

- Add the `objects` command group covering all five object search and listing endpoints of the Capacities Public API (`1.0.0`):
  - `capacities objects search` (`POST /objects/search`) — non-paginated search with query, optional `structureIds` filter, `limit` (1..50, default 20), and `--data <inline|@file|->` support (never accepts `--cursor` or `--all`).
  - `capacities objects structure <structureId>` (`GET /objects/structure`) — cursor-paginated listing by structure ID.
  - `capacities objects tag <tagId>` (`GET /objects/tag`) — cursor-paginated listing by tag UUID.
  - `capacities objects collection <collectionId>` (`GET /objects/collection`) — cursor-paginated listing by collection UUID.
  - `capacities objects time` (`GET /objects/time`) — cursor-paginated listing by `createdAt` or `lastUpdated` time range (`--mode`, `--from`, `--to`, optional repeated `--structure-id`).
- Return paginated list results in the `{ items, nextCursor }` contract (with `nextCursor: null` when `hasMore` is `false` or on the last page), supporting `--cursor <uuid>`, `--page-size <1..100>` (default 100), and `--all` (NDJSON streaming one item per line).
- Implement paginated `--fields` validation and projection so field paths apply directly to each item in `{ items, nextCursor }` responses and streamed `--all` NDJSON items, rejecting unknown fields before sending any API request.
- Specify and implement mid-stream error and HTTP 429 recovery during `--all` pagination: keep already-emitted NDJSON items on stdout and report the failure on stderr (for 429, exit code 5, `rate_limited`, `retryable: true`, `details.retryAfterSeconds`, and `details.nextCursor` so callers can resume with `--cursor`, without ever retrying 429 automatically).
- Add `@capacities/api`-matching nested query serialization (`range[from]`, `range[to]`, repeated `structureId`) to `CapacitiesHttpClient`.
- Extend `test/fixtures/api.ts`, `test/e2e/fake-server.ts`, unit tests, and subprocess e2e tests (source and compiled binary) covering all five commands, pagination, NDJSON streaming, mid-stream 429 recovery, `--fields`, `--pretty`, `--data`, and validation failures.

Out of scope: single-object CRUD (`GET`/`POST`/`PATCH`/`DELETE /object`, URL capture, markdown export/import), media uploads, block mutations, daily notes, and live-API integration tests.

## Capabilities

### New Capabilities
- `objects`: Searching objects (`objects search`) and paginated listing of object summaries by structure, tag, collection, and time range (`objects structure`, `objects tag`, `objects collection`, `objects time`).

### Modified Capabilities
- `cli-output`: Clarify stdout behavior when a streaming `--all` paginated command fails mid-stream (already-emitted items stay on stdout while the error is written to stderr) and add mid-stream HTTP 429 recovery details (`details.nextCursor`, `details.retryAfterSeconds`) for `--all` pagination.

## Impact

- `src/api/routes.ts` and `src/api/client.ts`: five new `objects` routes using `@capacities/api` response schemas and nested query parameter serialization (`range[from]`, `range[to]`).
- `src/core/fields.ts`: paginated `{ items, nextCursor }` schema detection and item-level field validation/projection.
- `src/cli/command.ts`, `src/cli/constants.ts`, `src/cli/program.ts`, `src/cli/manifest.ts`: support for repeated options, streaming `--all` pagination in the command pipeline, and paginated `--fields` handling.
- `src/commands/objects/index.ts` and `src/commands/index.ts`: new `objects` command group and group summary.
- `test/fixtures/api.ts`, `test/e2e/fake-server.ts`, `test/e2e/objects.test.ts`, `test/e2e/discovery.test.ts`, and unit tests.
- No new runtime or dev dependencies; uses existing `@capacities/api`, `zod`, and `commander`.
