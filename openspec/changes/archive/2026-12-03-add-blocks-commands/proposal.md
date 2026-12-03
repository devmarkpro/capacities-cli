# Proposal

Issue #9 (`feat(blocks): add block append, daily note append, update, and delete commands`).

## Why

`capacities-cli` supports object CRUD, Markdown export/import, and search/listing, but agents and users still cannot append blocks to an object or daily note, edit an individual block, or delete a block. Adding the `blocks` command group covers all four block and daily-note endpoints in the Capacities Public API (`1.0.0`) with full `@capacities/api` schema validation, offline dry-run previews, and destructive confirmation guards.

## What Changes

- Add the `blocks` command group (`GROUP_SUMMARIES` entry `"blocks"` in `src/commands/index.ts`, commands implemented in `src/commands/blocks/index.ts` and exported as `BLOCKS_COMMANDS`) covering all four block endpoints from `@capacities/api` (`1.2.0`):
  - `capacities blocks append [id]` (`POST /blocks/append`): append content to an object as either `blocks` or `markdown` (mutually exclusive, validated locally), supporting positioning (`--position <start|end|after_block>`, `--after-block <blockId>`), parent block (`--parent-block-id <id>`), property targeting (`--property-id <id>`), literal `--markdown <text>`, `--file <path|->`, and `--data <inline|@file|->` with strict conflict checks, offline `--dry-run`, and `"changed": true` output alongside the updated object.
  - `capacities blocks daily-note-append` (`POST /blocks/daily-note/append`): append content to a daily note as either `blocks` or `markdown` (mutually exclusive, processed asynchronously by Capacities), supporting `--date <iso8601>`, `--no-timestamp`, literal `--markdown <text>`, `--file <path|->`, and `--data <inline|@file|->` with conflict checks and offline `--dry-run`. Handles the empty `200 OK` API response cleanly without triggering `api_error` or `response_schema_mismatch`, returning `{"changed":true,"queued":true,"date":...,"noTimeStamp":...}`.
  - `capacities blocks update [id] [blockId]` (`PATCH /blocks/block`): update a single block's content via `--data <inline|@file|->` or convenience flags (`--property-id <id>`, `--text <text>` for plain `TextBlock` replacement) validated against `@capacities/api` schemas, with conflict checks, offline `--dry-run`, and `"changed": true` output alongside the updated object.
  - `capacities blocks delete <objectId> <blockId>` (`DELETE /block`): delete a single block (and its nested child blocks) using hardened UUID `objectId` and `blockId` identifiers, marked `destructive` with `--yes` confirmation (exit code 9 with `details.argv` and shell-safe `nextSteps` when non-interactive), offline `--dry-run`, and `"changed": true` output alongside the updated parent object returned by the API.
- Register `blocksAppend`, `blocksDailyNoteAppend`, `blocksUpdate`, and `blocksDelete` in `src/api/routes.ts` (preserving the upstream path asymmetry: `PATCH /blocks/block` vs `DELETE /block`, with `responseSchema: undefined` on `POST /blocks/daily-note/append` and `getObjectResponseSchema` on the other three routes).
- Add SDK-validated fixtures in `test/fixtures/api.ts`, bind all four routes in `scripts/check-api-drift.ts` (including `blocksDailyNoteAppend: null`), refresh `scripts/api-sdk-baseline.json`, add fake-server handlers in `test/e2e/fake-server.ts`, and add subprocess e2e coverage in `test/e2e/blocks.test.ts` and `test/e2e/discovery.test.ts`.

### Out of Scope

- Media multipart upload endpoints (`/object/media/upload*`).
- Changes to existing `object`, `object markdown`, `objects`, or `space` commands.
- Changes to global `cli-output`, `cli-errors`, `cli-input`, or `cli-discovery` specs.
- Client-side Markdown-to-block conversion (Capacities handles Markdown conversion server-side).

## Capabilities

### New Capabilities

- `blocks`: Appending structured blocks or Markdown to objects and daily notes, updating a single block, and deleting a single block (with destructive confirmation) through the Capacities Public API.

### Modified Capabilities

None.

## Impact

- `src/api/routes.ts`, `scripts/check-api-drift.ts`, `scripts/api-sdk-baseline.json`: Register the four block routes and fixture bindings and refresh the SDK drift baseline.
- `src/commands/blocks/index.ts`, `src/commands/index.ts`: Implement and register the `blocks` command group (reusing shared object helpers from `src/commands/object/shared.ts` and `readFileOrStdin` / `mergeBody` / `identifier` from `src/core/input.ts`).
- `test/fixtures/api.ts`, `test/e2e/fake-server.ts`, `test/e2e/blocks.test.ts`, `test/e2e/discovery.test.ts`: Add SDK-validated fixtures, fake-server endpoints (empty `200 OK` on `/blocks/daily-note/append`, JSON object responses on `/blocks/append`, `/blocks/block`, and `/block`), and subprocess e2e tests.
- `README.md`: Document the `blocks` command group in the available commands list (during implementation).
- No new runtime dependencies; all API request and response schemas come from `@capacities/api` (`1.2.0`).
