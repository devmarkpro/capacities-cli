# Design

## Context

See `proposal.md` for motivation and scope.

`capacities-cli` routes every command through the shared `defineCommand` pipeline (`src/cli/program.ts`), a typed `CapacitiesHttpClient` (`src/api/client.ts`), an `Output` writer (`src/core/output.ts`) with `Output.item<T>(data)` for NDJSON streaming, and a field-selection utility (`src/core/fields.ts`).

The Capacities Public API `1.0.0` (via `@capacities/api` 1.2.0) exposes five object discovery endpoints:
- `POST /objects/search` (`searchObjectsBodySchema` -> `searchObjectsResponseSchema`)
- `GET /objects/structure` (`listObjectsByStructureParamsSchema` -> `listObjectsResponseSchema`)
- `GET /objects/tag` (`listObjectsByTagParamsSchema` -> `listObjectsResponseSchema`)
- `GET /objects/collection` (`listObjectsByCollectionParamsSchema` -> `listObjectsResponseSchema`)
- `GET /objects/time` (`listObjectsByTimeParamsSchema` -> `listObjectsResponseSchema`)

All four `GET` endpoints return `{ results: SearchObjectResult[], nextCursor: string | null, hasMore: boolean }` and share a rate limit of 30 requests per 60 seconds. The SDK serializes nested query parameters using bracket notation (`range[from]`, `range[to]`) and repeats array parameters (`structureId=A&structureId=B`).

## Goals / Non-Goals

**Goals:**
- Keep all five new commands on the shared `defineCommand` pipeline and `CapacitiesHttpClient` with minimal, well-scoped extensions for pagination streaming, repeatable options, and nested query serialization.
- Ground every API request and response schema in `@capacities/api` Zod exports without duplicating API types.
- Implement paginated `--fields` validation and projection in `src/core/fields.ts` so single-page `{ items, nextCursor }` results and `--all` NDJSON items project identically.
- Ensure mid-stream HTTP 429 during `--all` preserves already-emitted stdout lines, never retries, and gives agents exact recovery data (`details.nextCursor`, `details.retryAfterSeconds`, `nextSteps`).

**Non-Goals:**
- Automatic retry or backoff loops on HTTP 429 (forbidden by `cli-errors`).
- A separate command base class or pipeline outside `defineCommand`.

## Decisions

### 1. Streaming `--all` inside the shared `defineCommand` pipeline
- **Decision:** Keep paginated commands as standard `defineCommand` definitions with `output: paginatedListSchema(searchObjectResultSchema)` (`{ items, nextCursor }`). Expose `context.streamPaginated({ initialCursor, fetchPage, responseSchema })` on `CommandExecutionContext` backed by `streamAllPages` in `src/core/pagination.ts`.
  - When `--all` is omitted, the command fetches one page via `CapacitiesHttpClient.callRoute(...)`, validates the response with `responseSchema` in `mapApiListPage`, maps valid `{ results, nextCursor, hasMore }` responses to `{ items, nextCursor: hasMore ? nextCursor : null }`, and passes schema-mismatched raw payloads through unchanged per `cli-output`.
  - When `--all` is set, the command delegates to `context.streamPaginated(...)`, which marks the invocation as streamed (so even a 0-item `--all` run produces empty stdout instead of a JSON envelope), validates each page against `responseSchema` (failing closed with `api_error` and exit code 1 after `CapacitiesHttpClient`'s `response_schema_mismatch` warning if a page is malformed, preserving any items emitted from earlier valid pages and making no further requests — declared explicitly in the `cli-output` spec delta), emits each item via `output.item(...)` after applying validated `fieldPaths`, finishes with exit 0 only when `hasMore === false` (failing with `api_error` if `hasMore === true` without a usable continuation cursor or if a cursor repeats), and enriches mid-stream HTTP 429 errors with `details.nextCursor` and a resume `nextSteps` command (with zero retries).
- **Alternatives considered:**
  - *Writing directly to `output.item(...)` inside command handlers with an `output.hasStreamedItems` flag:* rejected because an empty `--all` run (0 items) would never flip the flag and would fall through to printing `{"items":[],"nextCursor":null}`.
  - *Adding a separate streaming command interface outside `defineCommand`:* rejected to preserve one uniform command registry, help generator, and `capacities schema` manifest pipeline.

### 2. Paginated `--fields` validation and projection in `src/core/fields.ts`
- **Decision:** Detect the canonical paginated `{ items: [...], nextCursor: string | null }` envelope in both `assertFieldPathsExist` and `selectFields`:
  - `assertFieldPathsExist` validates paths against the `items` element schema and reports item fields on unknown-field errors before any HTTP request is sent.
  - `selectFields` projects each element of `items` while preserving `nextCursor` (falling back to normal projection if a schema mismatch produces a non-envelope payload).
- **Rationale:** Matches the `cli-output` spec requirement that paginated `--fields` applies directly to each item and works identically for single-page and `--all` outputs.

### 3. Nested query serialization in `CapacitiesHttpClient`
- **Decision:** Extend `RequestOptions.query` in `src/api/client.ts` with recursive `appendQueryParams` matching `@capacities/api`'s `appendSearchParams`: nested objects serialize as `parent[child]` (`range[from]`, `range[to]`), arrays append repeated keys (`structureId=A&structureId=B`), and `null`/`undefined` entries are skipped.
- **Alternatives considered:** Flattening `range[from]` manually in `objects time`. Rejected because supporting nested query objects cleanly in `CapacitiesHttpClient` matches the SDK convention and keeps `--dry-run` query inspection consistent.

### 4. Repeatable options, body-field mapping, and strict numeric CLI parsing
- **Decision:**
  - Add optional `repeatable?: boolean` to `OptionMetadata` / `CommandOptionSpec` and `optionMetadataSchema` so Commander collects repeated flags (`--structure-id A --structure-id B`) into a string array.
  - Add optional `field?: string` to `OptionMetadata` / `CommandOptionSpec` (omitted from the public schema manifest) so `objects search --structure-id <id>` maps into the API body field `structureIds` and participates automatically in `mergeBody` conflict detection against `--data '{"structureIds":[...]}'`.
  - Parse `type: "number"` CLI option values strictly in `src/cli/program.ts` (coercing non-empty finite numeric strings on CLI flags, including arrays when `repeatable: true`, while keeping raw JSON types intact for `--data`) so invalid numeric strings fail Zod validation cleanly with `invalid_input` (exit code 2) without `z.coerce.number()` turning `""` into `0`.
- **Alternatives considered:** Naming the search flag `--structure-ids` or accepting comma-separated strings. Rejected because `--structure-id <id>` (repeatable) is consistent with `objects time --structure-id <id>` and avoids delimiter ambiguity.

### 5. SDK-grounded schemas and identifier hardening
- **Decision:**
  - Derive pagination fields (`cursor`, `pageSize`), response page envelope (`listObjectsResponseSchema`), and endpoint identifiers (`id` on `listObjectsByStructureParamsSchema`, `listObjectsByTagParamsSchema`, `listObjectsByCollectionParamsSchema`) directly from `@capacities/api` schemas, adding `identifier(...)` hardening and `--all` for CLI safety.
  - Derive `objects search` input from `searchObjectsBodySchema` (with `[query]` optional in Commander so `--data` can provide `query`, and required in Zod).
  - Derive `objects time` validation from `listObjectsByTimeBodySchema` (`mode`, `range.from`, `range.to` with offset-required ISO 8601 datetime validation and `from <= to` refinement, plus `structureId` 1..25).
  - Keep `objects search --limit` without a Commander default (documenting the API default of 20) so omitted `--limit` never injects unexpected fields or conflicts with `--data`. Default `--page-size` to `100` matching `listObjectsParams` and `CapacitiesClient.objects.*`.

### 6. Security, Redaction, and Cross-Platform Considerations
- **Security & Redaction:**
  - All five commands resolve credentials via `requireToken(...)` and register the token with `context.output.registerSecret(token)` before calling `CapacitiesHttpClient`.
  - Every identifier input is hardened via `identifier(...)` before network I/O.
  - `Output.item(...)` redacts every streamed NDJSON line; `Output.error(...)` redacts mid-stream error payloads; `--pretty` sanitizes terminal escape sequences from untrusted object titles.
  - Paginated field selection continues blocking prototype-pollution segments (`__proto__`, `prototype`, `constructor`).
- **Cross-Platform (macOS, Linux, Windows):**
  - Extract shared POSIX/PowerShell argument quoting into `src/core/shell-quote.ts` so both `src/core/confirm.ts` and `src/core/pagination.ts` produce safe resume commands on every OS.
  - Emit `\n`-delimited NDJSON lines consistently across platforms.

## Risks / Trade-offs

- **[Risk] Partial stdout on mid-stream `--all` failure** -> Explicitly specified in the `cli-output` spec delta. Every emitted line before failure is a complete JSON object followed by `\n`; the error is written to stderr with exit code 5 and `details.nextCursor` so agents can parse partial results and resume with `--cursor`.
- **[Risk] Infinite loop if the upstream API repeats a cursor with `hasMore: true`** -> Track visited cursors per `--all` run and fail with `api_error` if a cursor repeats.
- **[Risk] `objects search` positional `[query]` vs `--data`** -> Optional positional `[query]` in Commander with required `query` in Zod allows both positional and `--data` usage while preserving `usage_error` conflict detection when both are passed.
- **[Risk] Backwards compatibility of `selectFields` for non-paginated commands** -> Paginated detection triggers only on the exact two-key `{ items, nextCursor }` contract shape, leaving `space get`, `space structures`, and `objects search` (`{ results }`) unchanged.
