# Design

## Context

See `proposal.md` for motivation and scope (`Issue #9`) and `specs/blocks/spec.md` for observable CLI behavior.
`capacities-cli` already implements `object` (`get`, `create`, `update`, `delete`, `create-url`, and `object markdown ...`) and `objects` (`search`, `structure`, `tag`, `collection`, `time`) through the shared `defineCommand` pipeline (`src/cli/program.ts`), `CapacitiesHttpClient.callRoute` (`src/api/client.ts`), `API_ROUTES` (`src/api/routes.ts`), and `scripts/check-api-drift.ts`.

The shared pipeline already supports async `normalizeInput` with `dataSource`, lazy `readData`, `readFileOrStdin`, destructive `--yes` confirmation (`confirmDestructiveAction`), offline `--dry-run` (`DryRunInterrupt`), and void empty-`200 OK` routes (`responseSchema: undefined`). The four block endpoints build directly on these primitives with zero changes required to `src/cli/program.ts`, `src/core/*`, or `CapacitiesHttpClient`.

## Goals / Non-Goals

**Goals:**
- Implement `blocks append`, `blocks daily-note-append`, `blocks update`, and `blocks delete` through the shared `defineCommand` pipeline and `CapacitiesHttpClient.callRoute` with zero transport or pipeline departures.
- Ground all request and response shapes in `@capacities/api` (`appendBlocksRequestSchema`, `appendBlocksPositionSchema`, `saveToDailyNoteBodySchema`, `patchBlockRequestSchema`, `deleteBlockParamsSchema`, `getObjectResponseSchema`).
- Preserve the upstream API path asymmetry (`PATCH /blocks/block` vs `DELETE /block`) and response asymmetry (empty `200 OK` on `POST /blocks/daily-note/append` vs `GetObjectResponse` JSON on the other three routes).
- Keep CLI-only ergonomics (`--file`, `--position`, `--after-block`, `--no-timestamp`, `--text`) out of the API body JSON Schema in `capacities schema` while checking all flag conflicts and double-stdin collisions before reading files or stdin.
- Maintain full agent contract compliance (`cli-output`, `cli-errors`, `cli-input`, `cli-discovery`) across macOS, Linux, and Windows.

**Non-Goals:**
- Modifying `src/cli/program.ts`, `src/api/client.ts`, or any global `cli-*` specification.
- Client-side Markdown parsing or conversion into `WritableApiBlock` trees.
- Adding media upload commands or modifying existing `object` commands.

## Decisions

### 1. Module layout and reuse of shared object helpers

**Decision:** Create `src/commands/blocks/index.ts` exporting `BLOCKS_COMMANDS`, register it in `COMMANDS` and add `"blocks"` to `GROUP_SUMMARIES` in `src/commands/index.ts`. Reuse `API_ENVIRONMENT`, `createApiClient`, `attachChangedFlag`, `mutatedObjectOutputSchema`, `renderObjectText`, `uuidIdentifierSchema`, and `isPlainRecord` from `src/commands/object/shared.ts` (and `identifier`, `mergeBody`, `readFileOrStdin` from `src/core/input.ts`).

Three of the four block endpoints return `GetObjectResponse` (`getObjectResponseSchema`), so reusing `mutatedObjectOutputSchema`, `attachChangedFlag`, and `renderObjectText` avoids duplicating object summary formatting, schema-mismatch protection, and client setup without drive-by refactoring of existing `object` files.

**Alternatives considered:**
- Duplicating object rendering and client helpers inside `src/commands/blocks/`: Creates maintenance drift and unnecessary code duplication.
- Moving `src/commands/object/shared.ts` to a new `src/commands/shared/` directory: Unnecessary file churn across `object` modules outside Issue #9's scope.

### 2. API routes, upstream path asymmetry, fixtures, and drift baseline

**Decision:** Register four routes in `src/api/routes.ts`:
- `blocksAppend`: `POST /blocks/append` with `responseSchema: getObjectResponseSchema`
- `blocksDailyNoteAppend`: `POST /blocks/daily-note/append` with `responseSchema: undefined` (matches SDK `responseBody: null` and lets `CapacitiesHttpClient.callRoute` accept empty `200 OK` without `api_error` or `response_schema_mismatch`)
- `blocksUpdate`: `PATCH /blocks/block` with `responseSchema: getObjectResponseSchema`
- `blocksDelete`: `DELETE /block` with `responseSchema: getObjectResponseSchema`

Add three SDK-validated fixtures in `test/fixtures/api.ts` (`APPENDED_BLOCKS_OBJECT_FIXTURE`, `UPDATED_BLOCK_OBJECT_FIXTURE`, `DELETED_BLOCK_OBJECT_FIXTURE`), serve all four endpoints in `test/e2e/fake-server.ts` (returning empty `200 OK` on `POST /blocks/daily-note/append`, validating `objectId` and `blockId` query params on `DELETE /block`, and returning the corresponding object fixtures on the other three routes), register all four routes in `FIXTURE_BINDINGS` in `scripts/check-api-drift.ts` (`blocksDailyNoteAppend: null`), and refresh `scripts/api-sdk-baseline.json` via `bun run scripts/check-api-drift.ts --write-baseline` (confirming only `cliRoutes` changes).

**Alternatives considered:**
- Reusing `OBJECT_FIXTURE` across all three object-returning block routes: Dedicated fixtures make e2e assertions explicit about appended, updated, and deleted block states while remaining 100% validated against `getObjectResponseSchema` and `check-api-drift.ts`.

### 3. Input schemas, identifier hardening, and SDK composition

**Decision:** Compose every command's `input` schema from `@capacities/api` without hand-writing API shapes:
- `blocks append`: Build an object schema from `appendBlocksRequestSchema.shape` with hardened `id` (`identifier(z.uuid())`), optional `propertyId` and `parentBlockId` (`identifier(z.string().min(1)).optional()`), hardened `position` (matching `appendBlocksPositionSchema` with `after_block.id` wrapped in `identifier(z.string().min(1))`), and SDK `blocks` and `markdown` fields, plus `.superRefine` enforcing `blocks` vs `markdown` exact mutual exclusion (matching `appendBlocksRequestSchema`'s refinement). Keeping top-level `z.object` + `.superRefine` ensures `capacities schema` emits clean top-level JSON Schema properties while preserving the exact SDK constraint.
- `blocks daily-note-append`: Use `saveToDailyNoteBodySchema` directly from `@capacities/api` (already validates optional `date`, optional `noTimeStamp`, `blocks`/`markdown`, max markdown length, and exact-one-of mutual exclusion).
- `blocks update`: Use `patchBlockRequestSchema.extend({ id: uuidIdentifierSchema, blockId: identifier(z.string().min(1)), propertyId: identifier(z.string().min(1)).optional() })`, preserving SDK `block: writableApiBlockSchema`.
- `blocks delete`: Use `z.object({ objectId: identifier(deleteBlockParamsSchema.shape.objectId), blockId: identifier(deleteBlockParamsSchema.shape.blockId) })`, enforcing UUID format and identifier hardening on both required positional arguments.

Note on block ID format: In `@capacities/api`, `deleteBlockParamsSchema.blockId` is `z.uuid()`, whereas `patchBlockRequestSchema.blockId`, `appendBlocksRequestSchema.parentBlockId`, and `after_block.id` are `z.string().min(1)` / `z.string().optional()`. Hardening the string fields with `identifier(z.string().min(1))` blocks traversal and control characters while honoring the SDK's non-UUID allowance on append/update, and hardening `DELETE /block` with `identifier(z.uuid())` honors the SDK's UUID requirement on delete.

**Alternatives considered:**
- Requiring `z.uuid()` on `parentBlockId`, `after_block.id`, and `blocks update`'s `blockId`: Stricter than `@capacities/api`, which could reject valid non-UUID block identifiers accepted by the API.
- Skipping `identifier(...)` on string block/property IDs: Violates the `cli-input` identifier hardening requirement against `..`, path separators, whitespace, and control characters.

### 4. Convenience flags, conflict ordering, and Commander `--no-timestamp` handling

**Decision:** Keep all convenience-to-API mapping inside each command's `normalizeInput` hook (using the shared `defineCommand` pipeline with no pipeline departures):
- **Optional positionals for body commands**: `blocks append [id]` and `blocks update [id] [blockId]` make positional IDs optional so callers can either pass ergonomic positionals (`capacities blocks append <id> --markdown "..."`) or pass the complete raw API JSON body via `--data` (`capacities blocks append --data '{"id":"...","blocks":[...]}'`), while rejecting duplicates between positionals and `--data` with `usage_error`.
- **Position flags on `blocks append`**: `--position <start|end|after_block>` and `--after-block <blockId>` map into the SDK's `position` discriminated union (`{ type: "start" }`, `{ type: "end" }`, or `{ type: "after_block", after_block: { id } }`). Invalid `--position` values fail locally with `invalid_input` listing `start`, `end`, and `after_block`; `--position start|end` combined with `--after-block`, `--position after_block` without `--after-block`, or either flag combined with `position` in `--data` fails with `usage_error`.
- **Markdown file loading (`blocks append`, `blocks daily-note-append`)**: Mirror `object markdown create|update`: check `--markdown` + `--file` and `raw.dataSource === "-" && raw.flags.file === "-"` before calling `raw.readData()`, merge top-level flags via `mergeBody`, then check `Object.hasOwn(base, "markdown")` before reading `--file` via `readFileOrStdin`. Keep `--markdown` literal (no `@` or `-` expansion).
- **Commander `--no-timestamp` on `blocks daily-note-append`**: Commander interprets `--no-timestamp` as a negated boolean option named `timestamp` whose default value is `true` (`source === "default"`) and whose explicit CLI value is `false` (`source === "cli"`). Declare `{ flags: "--no-timestamp", name: "timestamp", field: "noTimeStamp", type: "boolean", description: "Omit the timestamp heading block (maps to noTimeStamp: true)." }`. In `normalizeInput`, ignore `raw.defaults` and only set `noTimeStamp: true` when `Object.hasOwn(raw.flags, "noTimeStamp")` (i.e., the user explicitly passed `--no-timestamp`), failing with `usage_error` naming `noTimeStamp` if `--data` also sets `noTimeStamp`. This prevents sending `"noTimeStamp": false` implicitly and keeps `capacities completion` emitting `--no-timestamp`.
- **`--text` on `blocks update`**: Maps to `{ type: "TextBlock", tokens: [{ type: "TextToken", text, style: {} }], hierarchy: { key: "Base", val: 0 } }` and fails with `usage_error` naming `block` if `--data` also provides `block`.

**Alternatives considered:**
- Using `--omit-timestamp` instead of `--no-timestamp`: Less idiomatic against the Capacities API field `noTimeStamp` and standard CLI naming; handling Commander's `--no-*` negation cleanly inside `normalizeInput` gives the intuitive `--no-timestamp` flag with zero surprises.
- Passing `blocks` via a custom `--blocks-json` flag: Duplicates `--data <inline|@file|->` unnecessarily; `--data` already supports inline JSON, `@file`, and `-` (stdin) for arbitrary nested `WritableApiBlock` payloads.

### 5. `blocks daily-note-append` result contract and destructive `blocks delete`

**Decision:**
- `blocks daily-note-append` returns `{ changed: true, queued: true, date: input.date ?? null, noTimeStamp: input.noTimeStamp === true }` (schema: `z.object({ changed: z.boolean(), queued: z.boolean(), date: z.string().nullable(), noTimeStamp: z.boolean() })`). Using non-optional `date: string | null` keeps `--fields` projection predictable, and `queued: true` communicates the API's asynchronous processing explicitly to agents. `--pretty` renders status (`Queued daily note append`), date (`today (default)` or the ISO string), and timestamp (`included` or `omitted`) via `formatFields`.
- `blocks delete` declares `effect: "destructive"`, `idempotent: true`, and `confirmPrompt: (input) => \`Delete block ${input.blockId} (and any nested child blocks) from object ${input.objectId}?\``. The shared `runCli` pipeline enforces `--yes` / exit code 9 (with `details.argv` and shell-safe `nextSteps`) and allows `--dry-run` to bypass confirmation and credentials offline. Unlike `object delete`, `DELETE /block` returns `GetObjectResponse`, so `blocks delete` returns `attachChangedFlag(updated)` and renders via `renderObjectText(data, style, "Deleted block from object")`.

**Alternatives considered:**
- Returning only `{ changed: true }` for `blocks daily-note-append`: Gives agents less context about whether the append was asynchronous (`queued`) or which date/timestamp options were applied.

### 6. Security, redaction, and cross-platform implications

- **Identifier hardening**: Every identifier (`id`, `objectId`, `blockId`, `propertyId`, `parentBlockId`, `position.after_block.id`) is validated through `identifier(...)` from `src/core/input.ts` before any network call or confirmation prompt, blocking `..`, `/`, `\`, `?`, `#`, `%`, whitespace, and control/bidi characters.
- **Secret redaction**: `createApiClient` calls `context.output.registerSecret(token)` immediately upon resolving a token; `--dry-run` skips `requireToken` completely and redacts `Authorization` (`Bearer ***`).
- **Destructive guard**: `blocks delete` cannot run non-interactively without `--yes` (fails closed with exit code 9 before any API request).
- **Terminal safety**: `Output.result` sanitizes terminal escapes before `renderText`, preventing ANSI/control injection from untrusted object titles/properties returned by block mutations, and omits ANSI colors whenever piped or `NO_COLOR`/`TERM=dumb` is set.
- **Cross-platform (macOS, Linux, Windows)**: File reading uses `runtime.readFile` (UTF-8) with no shell invocation or line-ending assumptions (`\r\n` and `\n` serialize cleanly inside JSON bodies). Subprocess e2e tests use `node:os` `tmpdir()` and `node:path` `join(...)` with cleanup in `afterEach`.

## Risks / Trade-offs

- **Risk:** Commander's `--no-timestamp` option automatically populates `timestamp: true` in `defaults`, which could leak `noTimeStamp: true` into API requests if `raw.defaults` were merged blindly.
  - **Mitigation:** Do not spread `raw.defaults` in `blocks daily-note-append`'s `normalizeInput`; inspect only `raw.flags` (explicitly passed CLI options) and add subprocess e2e tests covering both default invocation (verifying `noTimeStamp` is absent from the request body) and `--no-timestamp` (verifying `noTimeStamp: true` is sent and conflicts with `--data '{"noTimeStamp":...}'`).
- **Risk:** Recursive `writableApiBlockSchema` / `apiBlockSchema` fields in `input` and `output` schemas could cause issues in `z.toJSONSchema` (used by `capacities schema`, `--fields`, and `completion`).
  - **Mitigation:** `mutatedObjectOutputSchema` and `writableApiBlockSchema` are already exercised in `object create` / `object update`; verify `capacities schema blocks <subcommand>`, `--fields`, and `capacities completion` in subprocess e2e tests and `src/commands/registry.test.ts`.
- **Risk:** Upstream API path asymmetry (`PATCH /blocks/block` vs `DELETE /block`) could be mistyped in routes or fake-server handlers.
  - **Mitigation:** `bun run check:api-drift` checks every `API_ROUTES` method + path + responseSchema directly against `@capacities/api`'s runtime contract, catching any mismatch immediately.
