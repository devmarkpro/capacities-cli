# Tasks

## 1. Shared Pipeline, Routes & Drift Baseline

- [x] 1.1 Extend `src/core/input.ts` (`readFileOrStdin`), `src/cli/command.ts` (`dataSource`, lazy `readData`, `runtime`, and async `normalizeInput`), `src/cli/program.ts` (awaiting `normalizeInput` and passing `dataSource`, lazy `readData`, and `runtime`), and `src/commands/object/index.ts` (`await raw.readData()`), and verify with unit tests in `src/core/input.test.ts` and `src/cli/program.test.ts`.
- [x] 1.2 Register `objectMarkdownGet`, `objectMarkdownCreate`, and `objectMarkdownUpdate` in `src/api/routes.ts` using `@capacities/api` schemas, add `OBJECT_MARKDOWN_FIXTURE`, `CREATED_OBJECT_MARKDOWN_FIXTURE`, and `UPDATED_OBJECT_MARKDOWN_FIXTURE` to `test/fixtures/api.ts`, bind all three routes in `FIXTURE_BINDINGS` in `scripts/check-api-drift.ts`, refresh `scripts/api-sdk-baseline.json` via `bun run scripts/check-api-drift.ts --write-baseline` (confirming only `cliRoutes` changes), and verify `bun run check:api-drift` passes.

## 2. Fake Server Fixtures & Routes

- [x] 2.1 Implement `GET /object/markdown`, `POST /object/markdown`, and `PATCH /object/markdown` handlers in `test/e2e/fake-server.ts` backed by the SDK-validated fixtures (returning `cap_invalid_input` when required `id` query parameter is missing on `GET`), and verify module load and existing tests pass via `bun test`.

## 3. Object Markdown Subgroup Commands

- [x] 3.1 Share common object helpers cleanly between `src/commands/object/index.ts` and `src/commands/object/markdown.ts`, register `"object markdown"` in `GROUP_SUMMARIES` in `src/commands/index.ts`, export the new commands through `OBJECT_COMMANDS`, and implement `capacities object markdown get <id>` (`GET /object/markdown`) with subprocess e2e tests in `test/e2e/object-markdown.test.ts` asserting stdout, stderr, and exit codes across JSON output, `--pretty` raw sanitized Markdown (preserving frontmatter, stripping terminal escapes, no metadata headers, no ANSI codes when piped), `--fields` selection and unknown-field rejection, identifier hardening, 404 `not_found`, 401 token redaction, 429 no-retry, and `response_schema_mismatch` graceful `--pretty` fallback.
- [x] 3.2 Implement `capacities object markdown create` (`POST /object/markdown`) with `--data <inline|@file|->`, `--structure-id`, literal `--markdown <text>`, and `--file <path|->`, strict conflict checks (including `--markdown` + `--file`, `--structure-id` + `structureId`, `--markdown`/`--file` + `markdown`, and `--data -` + `--file -`), offline `--dry-run`, and `{ changed: true, ...object }` output; verify with subprocess e2e tests in `test/e2e/object-markdown.test.ts` asserting stdout, stderr, and exit codes across literal `--markdown` (including leading `@`), `--file <path>`, `--file -`, `--data` (`inline`/`@file`/`-`), `--pretty`, `--fields`, all conflict cases, unreadable `--file`, invalid/missing inputs, offline `--dry-run`, HTTP 402 `quota_reached`, HTTP 429 `rate_limited` without retries, and `response_schema_mismatch` preserving `changed: true`.
- [x] 3.3 Implement `capacities object markdown update <id>` (`PATCH /object/markdown`) with UUID identifier hardening, help and schema description notes stating that body content after YAML frontmatter is ignored and whiteboards only update `title` and `tags`, `--data <inline|@file|->`, literal `--markdown <text>`, and `--file <path|->`, strict conflict checks (`<id>` + `id`, `--markdown` + `--file`, `--markdown`/`--file` + `markdown`, and `--data -` + `--file -`), offline `--dry-run`, and `{ changed: true, ...object }` output; verify with subprocess e2e tests in `test/e2e/object-markdown.test.ts` asserting stdout, stderr, and exit codes across `--markdown`, `--file <path>`, `--file -`, `--data` (`inline`/`@file`/`-`), `--pretty`, `--fields`, help/schema descriptions, all conflict cases, invalid ID/missing markdown/unreadable `--file`, offline `--dry-run`, HTTP 404 `not_found`, and `response_schema_mismatch` preserving `changed: true`.

## 4. Discovery, Full Verification & Review

- [x] 4.1 Update `test/e2e/discovery.test.ts` for the `"object markdown"` group and sorted commands (`object markdown create`, `object markdown get`, `object markdown update`), verify `bun run dev -- schema object markdown get`, `create`, and `update`, and confirm `src/commands/registry.test.ts` passes.
- [x] 4.2 Run `bun run check` (lint, typecheck, lockfile check, `check:specs`, `check:api-drift`, unit + e2e tests) and `bun run test:binary` against the compiled binary and confirm everything passes cleanly.
- [x] 4.3 Run the read-only `pr-reviewer` subagent (`.agents/review-guidelines.md`) in a fresh context against the branch diff and Issue #8, and resolve all blocking and medium findings.

## Workflow follow-up

- Archive `openspec/changes/add-object-markdown/` via `openspec-archive-change` only after the pull request is merged to `main`.
