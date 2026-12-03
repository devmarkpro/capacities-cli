# Proposal

Issue #8 (`feat(object): add Markdown export, create, and frontmatter update commands`).

## Why

The `object` command group supports structured JSON CRUD and URL capture, while agents and users working with notes and frontmatter still lack Markdown commands. Adding the `object markdown` subgroup covers all three Markdown endpoints in the Capacities Public API (`1.0.0`), so callers can export objects as Markdown, create objects from Markdown, and update writable properties through YAML frontmatter.

## What Changes

- Add the `object markdown` subgroup (`GROUP_SUMMARIES` entry `"object markdown"` in `src/commands/index.ts`, commands implemented in `src/commands/object/markdown.ts` and exported via `OBJECT_COMMANDS`) covering three endpoints from `@capacities/api` (`1.2.0`):
  - `capacities object markdown get <id>` (`GET /object/markdown`): fetch an object as Markdown by UUID, return the SDK JSON payload by default, and render raw sanitized Markdown in `--pretty` mode without prepending metadata headers.
  - `capacities object markdown create` (`POST /object/markdown`): create an object from Markdown using `--data <inline|@file|->` or convenience flags (`--structure-id`, literal `--markdown`, or `--file <path|->`) with strict conflict checks, offline `--dry-run`, and `"changed": true` output.
  - `capacities object markdown update <id>` (`PATCH /object/markdown`): update writable object properties from YAML frontmatter using `<id>` plus `--data <inline|@file|->`, literal `--markdown`, or `--file <path|->`, documenting in help text and schema metadata that body content after frontmatter is ignored and whiteboards only update `title` and `tags`.
- Extend the shared command pipeline (`src/cli/command.ts`, `src/cli/program.ts`, `src/core/input.ts`) to support async `normalizeInput` hooks with access to `stdin`, `readFile`, the raw `--data` option string (`dataSource`), and a lazy `readData` loader so `--file <path|->` can load UTF-8 Markdown cleanly and reject `--data -` alongside `--file -` before reading stdin.
- Register `objectMarkdownGet`, `objectMarkdownCreate`, and `objectMarkdownUpdate` in `src/api/routes.ts`, add SDK-validated fixtures in `test/fixtures/api.ts`, bind the new routes and refresh the baseline in `scripts/check-api-drift.ts` and `scripts/api-sdk-baseline.json`, add fake-server handlers in `test/e2e/fake-server.ts`, and add subprocess e2e coverage in `test/e2e/object-markdown.test.ts` and `test/e2e/discovery.test.ts`.

### Out of Scope

- Media multipart upload endpoints (`/object/media/upload*`).
- Block-level endpoints (`/blocks/append`, `/block`, `/blocks/daily-note`).
- Changes to non-Markdown `object` CRUD commands or global `cli-output`, `cli-errors`, `cli-input`, and `cli-discovery` specs.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `object`: Extends `openspec/specs/object/spec.md` with Markdown export (`object markdown get`), creation (`object markdown create`), YAML frontmatter update (`object markdown update`), and mutation schema-mismatch handling for `object markdown create` and `object markdown update`.

## Impact

- `src/cli/command.ts`, `src/cli/program.ts`, `src/core/input.ts`: Add `readFileOrStdin`, `dataSource`, lazy `readData`, `runtime` on `RawCommandInput`, and optional async `normalizeInput`.
- `src/api/routes.ts`, `scripts/check-api-drift.ts`, `scripts/api-sdk-baseline.json`: Register the three `/object/markdown` routes and fixture bindings and update the baseline.
- `src/commands/object/markdown.ts`, `src/commands/object/shared.ts`, `src/commands/object/index.ts`, `src/commands/index.ts`: Implement and register the `object markdown` subgroup and extract shared object helpers.
- `test/fixtures/api.ts`, `test/e2e/fake-server.ts`, `test/e2e/object-markdown.test.ts`, `test/e2e/discovery.test.ts`: Add SDK-validated fixtures, fake-server endpoints, and subprocess tests.
- No new runtime dependencies; all API schemas come from `@capacities/api` (`1.2.0`).
