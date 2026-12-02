# Tasks

## 1. Shared HTTP, Field Selection, and Pagination Infrastructure

- [x] 1.1 Extend `CapacitiesHttpClient` (`src/api/client.ts`) with recursive bracket-notation query serialization matching `@capacities/api` (`range[from]`, `range[to]`, repeated array params) and register all five `objects` routes (`objectsSearch`, `objectsByStructure`, `objectsByTag`, `objectsByCollection`, `objectsByTime`) in `src/api/routes.ts` using `@capacities/api` response schemas; verify with unit tests in `src/api/client.test.ts`.
- [x] 1.2 Implement paginated `{ items, nextCursor }` field validation and projection in `src/core/fields.ts` so `--fields` validates against and projects onto each element of `items` while preserving `nextCursor` (and still blocking prototype-pollution keys); verify with unit tests in `src/core/fields.test.ts`.
- [x] 1.3 Extract shared cross-platform POSIX/PowerShell argument quoting (`src/core/shell-quote.ts`) reused by `src/core/confirm.ts`, and implement shared pagination streaming (`src/core/pagination.ts`) supporting `--all` NDJSON emission, per-item `--fields` projection, cursor-repeat loop guard, and mid-stream HTTP 429 recovery (`details.nextCursor`, `details.retryAfterSeconds`, `nextSteps`, exit code 5, zero retries); verify with unit tests in `src/core/pagination.test.ts` and `src/core/confirm.test.ts`.
- [x] 1.4 Extend `src/cli/command.ts`, `src/cli/constants.ts`, `src/cli/manifest.ts`, and `src/cli/program.ts` to support repeatable options (`repeatable`), body-field option mapping (`field`), strict numeric CLI option parsing, and `context.streamPaginated(...)` in the shared command execution pipeline; verify with unit tests in `src/cli/program.test.ts`.

## 2. Fixtures and Fake Capacities Server

- [x] 2.1 Add SDK-validated fixtures for `POST /objects/search` and paginated `GET /objects/{structure,tag,collection,time}` responses in `test/fixtures/api.ts`, and extend `test/e2e/fake-server.ts` with handlers for all five endpoints, multi-page cursor pagination, query parameter inspection, and configurable mid-stream HTTP 429 responses; verify fixtures parse cleanly against `@capacities/api` schemas.

## 3. `objects` Commands and Subprocess E2E Tests

- [x] 3.1 Implement `capacities objects search` in `src/commands/objects/index.ts` (non-paginated, `[query]`, repeatable `--structure-id`, `--limit` 1..50, `--data` conflict detection, `--fields`, `--pretty`, no `--cursor`/`--all`) and register the `objects` command group and group summary in `src/commands/index.ts`; verify with subprocess e2e tests in `test/e2e/objects.test.ts` asserting stdout, stderr, and exit codes.
- [x] 3.2 Implement `capacities objects structure <structureId>`, `capacities objects tag <tagId>`, and `capacities objects collection <collectionId>` in `src/commands/objects/index.ts` with hardened identifiers, `--cursor`, `--page-size` (1..100, default 100), `--all` NDJSON streaming, `--fields`, `--pretty`, and mid-stream HTTP 429 recovery; verify with subprocess e2e tests in `test/e2e/objects.test.ts` asserting stdout, stderr, and exit codes.
- [x] 3.3 Implement `capacities objects time` in `src/commands/objects/index.ts` with `--mode <createdAt|lastUpdated>`, `--from`, `--to`, repeatable `--structure-id` (1..25), local SDK-aligned validation, `range[from]`/`range[to]` query serialization, `--cursor`, `--page-size`, `--all`, `--fields`, and `--pretty`; verify with subprocess e2e tests in `test/e2e/objects.test.ts` asserting stdout, stderr, and exit codes.
- [x] 3.4 Update `test/e2e/discovery.test.ts` for the new `objects` group and sorted command entries, and verify `src/commands/registry.test.ts` and `capacities schema` manifest output.

## 4. Verification and Review

- [x] 4.1 Run `bun run check` (lint, typecheck, lockfile registry guard, OpenSpec strict validation, unit and e2e tests) and `bun run test:binary` against the compiled binary and verify all checks pass cleanly.
- [x] 4.2 Run the read-only `pr-reviewer` subagent (`.agents/review-guidelines.md`) in a fresh context against the branch diff and Issue #7, and resolve all blocking and medium findings.

## Workflow follow-up

- Open a pull request targeting `main` with Conventional Commits title, `Closes #7`, and the PR template (including AI assistance disclosure), and wait for CI checks to pass.
- Archive the OpenSpec change (`openspec-archive-change`) only after the pull request is merged to `main`.
