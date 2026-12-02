# Tasks

## 1. Shared API Transport, Route Table & Pipeline Support

- [x] 1.1 Extend `src/api/routes.ts` and `src/api/client.ts` to support void-response routes (`responseSchema: undefined`) for empty `200 OK` / `204 No Content` responses without `api_error` or `response_schema_mismatch`, register all 5 object routes (`objectGet`, `objectCreate`, `objectUpdate`, `objectDelete`, `objectCreateUrl`) using `@capacities/api` schemas, and verify with unit tests in `src/api/client.test.ts` covering empty 200/204, non-empty 200 on void routes, and typed route empty-200 regression.
- [x] 1.2 Add optional `repeatable?: boolean` option support (for repeatable `--collection <uuid>`) and dynamic `confirmPrompt` callback support in `src/cli/command.ts`, `src/cli/constants.ts`, `src/cli/manifest.ts`, and `src/cli/program.ts`, and verify with unit tests in `src/cli/program.test.ts` (including repeatable option merging, `--data` conflict checks, and dynamic confirmation prompts).

## 2. Fake Server Fixtures & Routes

- [x] 2.1 Add SDK-validated object fixtures (`OBJECT_FIXTURE`, `CREATED_OBJECT_FIXTURE`, `UPDATED_OBJECT_FIXTURE`, `URL_OBJECT_FIXTURE`) to `test/fixtures/api.ts` and implement `GET /object`, `POST /object`, `PATCH /object`, `DELETE /object` (returning empty `200 OK`), and `POST /object/url` in `test/e2e/fake-server.ts`; verify module load schema validation passes via `bun test`.

## 3. Object Command Group (`src/commands/object/index.ts`)

- [x] 3.1 Implement `capacities object get <id>` (`GET /object`) with UUID identifier hardening, exact JSON output, `--pretty` summary/properties renderer (with `safeParse` fallback), register the `object` group in `src/commands/index.ts`, and verify with subprocess e2e tests in `test/e2e/object.test.ts` asserting stdout, stderr, and exit codes for JSON, `--pretty`, `--fields` (valid + unknown), invalid/traversal IDs, 404 `not_found`, and auth errors.
- [x] 3.2 Implement `capacities object create` (`POST /object`) with `--data <inline|@file|->`, convenience flags (`--structure-id`, `--title`, repeatable `--collection`), strict conflict detection (top-level and nested `properties.title` / `collections`), offline `--dry-run`, and `{ changed: true, ...object }` output; verify with subprocess e2e tests in `test/e2e/object.test.ts` asserting stdout, stderr, and exit codes for inline/`@file`/`-` `--data`, convenience flags, conflicts, offline `--dry-run`, local validation failures, and HTTP 402 `quota_reached`.
- [x] 3.3 Implement `capacities object update <id>` (`PATCH /object`) with UUID identifier hardening, `--data <inline|@file|->`, convenience flags (`--title`, repeatable `--collection`), local requirement of at least one update field, explicit rejection of `deleteRequested: true` with `invalid_input` (exit code 2) and `nextSteps` pointing to `capacities object delete <id>` (while permitting `deleteRequested: false`), offline `--dry-run`, and `{ changed: true, ...object }` output; verify with subprocess e2e tests in `test/e2e/object.test.ts` asserting stdout, stderr, and exit codes across all happy, conflict, bypass-guard, restore, and dry-run scenarios.
- [x] 3.4 Implement `capacities object delete <id>` (`DELETE /object`) as a `destructive`, idempotent command supporting soft trash by default and `--hard` (`hardDelete=true`), handling empty `200 OK` responses cleanly with `{ changed: true, id, hardDelete }`, offline `--dry-run`, and `--yes` / exit code 9 confirmation; verify with subprocess e2e tests in `test/e2e/object.test.ts` asserting stdout, stderr, and exit codes for exit 9 without `--yes` (soft and `--hard`, checking `details.argv` and `nextSteps`), soft delete, hard delete, `--pretty`, and offline `--dry-run`.
- [x] 3.5 Implement `capacities object create-url [url]` (`POST /object/url`) with optional positional `[url]`, `--data <inline|@file|->`, convenience flags (`--title`, `--description`, `--markdown`), local validation of URL syntax and mutual exclusion of `markdown` and `blocks`, rate-limit documentation (10 req/60s), offline `--dry-run`, and `{ changed: true, ...object }` output; verify with subprocess e2e tests in `test/e2e/object.test.ts` asserting stdout, stderr, and exit codes for positional + flags, `--data`, conflicts, mutual exclusion, invalid URL, offline `--dry-run`, and HTTP 429 `rate_limited` without retries.

## 4. Discovery, Full Verification & Review

- [x] 4.1 Update `test/e2e/discovery.test.ts` for the `object` group and all 5 commands, and confirm `bun run dev -- schema` is deterministic and every new command entry validates via `src/commands/registry.test.ts`.
- [x] 4.2 Run `bun run check` (lint, typecheck, lockfile check, `openspec validate --all --strict` & `--archived --strict`, unit + e2e tests) and `bun run test:binary` against the compiled binary and confirm everything passes cleanly.
- [x] 4.3 Run the read-only `pr-reviewer` subagent (`.agents/review-guidelines.md`) in a fresh context against the branch diff and Issue #6, and resolve all blocking and medium findings.

## Workflow follow-up

- Archive `openspec/changes/add-object-crud/` via `openspec-archive-change` only after the pull request is merged to `main`.
