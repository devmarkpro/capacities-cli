# Proposal

Issue #6 (`feat(object): add object CRUD and URL capture commands`).

## Why

Agents and users can currently inspect a Capacities space and its structures (`capacities space get` / `space structures`), but cannot read, create, update, delete, or capture URLs as individual objects. Adding the core `object` command group enables end-to-end single-object workflows across the Capacities Public API (`1.0.0`) while establishing shared conventions for mutations, empty `200 OK` responses, and destructive confirmation guards.

## What Changes

- Add the `object` top-level command group (`GROUP_SUMMARIES` entry + `src/commands/object/index.ts`) covering five Capacities Public API endpoints:
  - `capacities object get <id>` (`GET /object`) — read a single object by UUID.
  - `capacities object create` (`POST /object`) — create a new object with `--data` and ergonomic convenience flags (`--structure-id`, `--title`, `--collection`).
  - `capacities object update <id>` (`PATCH /object`) — update properties, collections, or blocks on an existing object with `--data` and convenience flags (`--title`, `--collection`), while blocking destructive `deleteRequested` bypasses via `--data`.
  - `capacities object delete <id>` (`DELETE /object`) — move an object to trash by default, or permanently delete it with `--hard` (`hardDelete=true`), with destructive confirmation (`--yes` / TTY prompt, exit code 9).
  - `capacities object create-url [url]` (`POST /object/url`) — capture a URL as a web resource or media object with optional `--title`, `--description`, `--markdown`, or `--data`.
- Extend `CapacitiesHttpClient` and `API_ROUTES` to support endpoints whose contract declares an empty `200 OK` / `204 No Content` response (`responseSchema: undefined`) without triggering `api_error` or `response_schema_mismatch`.
- Extend `test/fixtures/api.ts`, `test/e2e/fake-server.ts`, `test/e2e/discovery.test.ts`, and add `test/e2e/object.test.ts` for full subprocess coverage (source and compiled binary).

### Out of Scope

- Object search and paginated listing endpoints (`/objects/search`, `/objects/structure`, `/objects/tag`, `/objects/collection`, `/objects/time`) — tracked separately.
- Object Markdown endpoints (`/object/markdown`) — tracked separately.
- Media multipart upload endpoints (`/object/media/upload*`) — tracked separately.
- Block-level endpoints (`/blocks/append`, `/block`, `/blocks/daily-note`) — tracked separately.

## Capabilities

### New Capabilities

- `object`: Single-object CRUD (`get`, `create`, `update`, `delete`) and URL capture (`create-url`) commands, including local validation, destructive delete guards, empty-200 handling, mutation `changed` reporting, and human-readable `--pretty` rendering.

### Modified Capabilities

- None. All five commands satisfy `cli-output`, `cli-errors`, `cli-input`, and `cli-discovery` without exceptions.

## Impact

- `src/api/routes.ts` & `src/api/client.ts`: Add 5 object routes and support void-response routes (`responseSchema: undefined`) for `DELETE /object` (and future void endpoints like media abort / daily-note append).
- `src/commands/object/index.ts` & `src/commands/index.ts`: New `object` command group and `GROUP_SUMMARIES.object`.
- `src/cli/program.ts` / `src/cli/manifest.ts`: No breaking changes; `--data`, `--dry-run`, `--yes`, `--fields`, and `capacities schema` wire automatically through `defineCommand`.
- `test/fixtures/api.ts`, `test/e2e/fake-server.ts`, `test/e2e/object.test.ts`, `test/e2e/discovery.test.ts`: Fixtures, fake-server routes, and subprocess e2e tests.
- No new runtime dependencies; all API schemas come from `@capacities/api` (`1.2.0`).
