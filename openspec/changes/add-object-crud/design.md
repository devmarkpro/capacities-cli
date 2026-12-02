# Design

## Context

See `proposal.md` for motivation and scope (Issue #6).
`capacities-cli` currently has `auth`, `space`, `schema`, and `version` commands wired through `defineCommand` (`src/cli/program.ts`), `CapacitiesHttpClient` (`src/api/client.ts`), and `API_ROUTES` (`src/api/routes.ts`).

Adding the 5 `object` endpoints introduces three first-of-their-kind patterns in this repository that subsequent command groups (`markdown`, `blocks`, `media`) will reuse:
1. Endpoints with an empty `200 OK` / `204 No Content` response (`DELETE /object`).
2. Body-bearing write commands combining `--data <inline|@file|->` with convenience flags that map into nested API fields (such as `--title` → `properties.title`, `--collection` → `collections[]`).
3. A real destructive API command (`object delete`) and a destructive-bypass guard on `PATCH /object` (`deleteRequested: true`).

## Goals / Non-Goals

**Goals:**
- Implement `object get`, `object create`, `object update`, `object delete`, and `object create-url` through the shared `defineCommand` pipeline with zero custom Commander wiring.
- Ground all API request and response schemas in `@capacities/api` (`getObjectResponseSchema`, `createObjectBodySchema`, `patchObjectBodySchema`, `createObjectFromUrlBodySchema`, `deleteObjectParamsSchema`, `publicApiStructureIdSchema`).
- Support void-response API routes cleanly in `API_ROUTES` and `CapacitiesHttpClient.callRoute`.
- Preserve full agent contract compliance (`cli-output`, `cli-errors`, `cli-input`, `cli-discovery`) across macOS, Linux, and Windows.

**Non-Goals:**
- Changing global `cli-output`, `cli-errors`, `cli-input`, or `cli-discovery` specs.
- Adding interactive prompts or editors for constructing rich block trees (agents and power users pass structured blocks via `--data`).
- Supporting object search/listing, Markdown endpoints, media uploads, or block mutations (separate issues).

## Decisions

### 1. Empty `200 OK` / void-response routes in `API_ROUTES` and `CapacitiesHttpClient`

**Decision:** Extend `ApiRoute` in `src/api/routes.ts` to allow `responseSchema: undefined` (representing endpoints whose `@capacities/api` contract defines `responseBody: undefined`, such as `DELETE /object`, `POST /object/media/upload/abort`, and `POST /blocks/daily-note`).
In `CapacitiesHttpClient.callRoute`:
- Overload/type `callRoute` so a route with `responseSchema: undefined` returns `Promise<void>` (or `Promise<undefined>`).
- When `route.responseSchema === undefined`, `this.request(...)` runs normally (so `--dry-run`, timeouts, auth, and HTTP error mapping still execute identically). If the API returns an empty `200 OK` or `204 No Content` (`raw === undefined`), return `undefined` without throwing `api_error` and without emitting a `response_schema_mismatch` warning. If a future API version returns a non-empty JSON body on a void route, ignore it silently (no warning, no failure) since the caller expects void.
- Typed routes (`responseSchema !== undefined`) keep their existing behavior: empty `200 OK` throws `api_error`, and malformed JSON emits `response_schema_mismatch` and returns raw data.

**Alternatives considered:**
- *Using `z.undefined()` as `responseSchema`*: Works for empty 200/204, but triggers a noisy `response_schema_mismatch` warning if the API ever returns `{}` on delete, and fails `z.toJSONSchema` cleanly if ever reused. Explicit `responseSchema: undefined` mirrors `@capacities/api`'s own `publicApiContract` (`responseBody: undefined`).
- *Calling `client.request()` directly inside `object delete`*: Bypasses `API_ROUTES`, breaking the single route-table invariant in `add-command`.

### 2. Destructive classification of `object delete` (soft trash and `--hard`)

**Decision:** Declare `capacities object delete <id>` as `effect: "destructive"`, `idempotent: true`, with `--hard` boolean option (`hardDelete=true` when set; omitted when not set so default moves to trash).
- Because `def.effect === "destructive"`, the shared pipeline in `src/cli/program.ts` automatically registers `--yes`, shows it in `capacities schema`, prompts `[y/N]` in a TTY, and fails with `confirmation_required` (exit code 9, `details.argv`, and shell-quoted `nextSteps`) when non-interactive without `--yes`.
- `--dry-run` skips confirmation (existing behavior in `src/cli/program.ts:335`) and skips token lookup so offline previews work without credentials.
- Both soft delete (trash) and `--hard` (permanent delete) require confirmation (`--yes` in non-interactive mode). Soft-deleting an object removes it from active collections, searches, and agent workflows, so guarding both modes uniformly avoids surprising agents and keeps `effect: "destructive"` 100% consistent with `cli-input` and `capacities schema` without adding custom confirmation branches outside the pipeline.
- The interactive prompt text distinguishes the two modes (`Move object <id> to trash?` vs `Permanently delete object <id>? This cannot be undone.`) — wait: `def.confirmPrompt` is currently a static `string` in `CommandDefinition`. We can allow `confirmPrompt?: string | ((input: z.output<InputSchema>) => string)` in `src/cli/command.ts` (small, backwards-compatible refinement) so interactive users see an accurate prompt naming the object ID and whether deletion is permanent.

**Alternatives considered:**
- *Making soft delete `write` and only `--hard` destructive*: Forces `object delete` to either split into two commands or bypass `def.effect === "destructive"` in `program.ts` (which would omit `--yes` from `capacities schema` or make `effect` misleading). Uniform `destructive` effect with clear soft vs `--hard` prompt is simpler, safer, and aligned with `cli-input`.

### 3. Blocking destructive bypass on `PATCH /object` (`deleteRequested`)

**Decision:** In `capacities object update <id>`:
- Reject `deleteRequested: true` locally inside the command's input validation/refinement with `invalid_input` (exit code 2) — specifically throw a `CliError("invalid_input", ...)` (or catch/refine with clear message + `nextSteps`) before any API call.
- Wait: `validateInput` wraps Zod issues into `invalid_input` without custom `nextSteps`. To provide a rich `nextSteps` pointing directly to `capacities object delete <id>`, we validate with the Zod schema (which accepts `deleteRequested: z.boolean().optional()` from `patchObjectBodySchema`, keeping `inputSchema` accurate) and immediately check `if (input.deleteRequested === true)` at the top of `run` — before `requireToken` and before constructing/calling the HTTP client (so it rejects even in `--dry-run` and without a token!).
- Even better: check before `dryRun` so `object update <id> --data '{"deleteRequested":true}' --dry-run` also fails with `invalid_input` (satisfying `cli-input`: dry-run still validates identically to live execution).
- Allow `deleteRequested: false` (restoring a trashed object is non-destructive and explicitly supported by `PATCH /object`).
- Enforce that at least one of `properties`, `collections`, `blocks`, or `deleteRequested: false` is provided.

**Alternatives considered:**
- *Enforcing `--yes` on `object update` when `deleteRequested: true`*: Would require adding `--yes` to a `write` command or dynamically escalating `effect`, muddying `capacities schema` and duplicating `object delete`. Rejecting `deleteRequested: true` and pointing to `capacities object delete <id>` keeps a single, auditable destructive path.

### 4. Convenience flags and `--data` merging for nested API fields

**Decision:**
The Capacities API uses typed property wrappers (`properties: { title: { type: "title", title: { value: "..." } } }`) and array fields (`collections: [uuid]`). Requiring every caller to construct nested JSON for simple creates/updates is verbose, while agents with full payloads want `--data`.

Provide focused convenience flags that map cleanly into the API body without hiding conflicts:
- **`object create`**:
  - `--structure-id <id>` (maps to `structureId`, hardened with `identifier(publicApiStructureIdSchema)`)
  - `--title <text>` (maps to `properties.title = { type: "title", title: { value: text } }`)
  - `--collection <uuid>` (repeatable option collected into `string[]`, maps to `collections`, each UUID hardened with `identifier(z.uuid())`)
  - `--data <inline|@file|->` (exact `createObjectBodySchema` JSON body)
- **`object update <id>`**:
  - `<id>` positional argument (hardened with `identifier(z.uuid())`)
  - `--title <text>` (maps to `properties.title`)
  - `--collection <uuid>` (repeatable option collected into `string[]`, maps to `collections`)
  - `--data <inline|@file|->` (exact `patchObjectBodySchema` body without requiring `id` since `<id>` is positional; passing `id` in `--data` triggers the standard `mergeBody` conflict error on `id`)
- **`object create-url [url]`**:
  - `[url]` optional positional argument (required unless supplied via `--data`)
  - `--title <text>` (maps to `properties.title`)
  - `--description <text>` (maps to `properties.description = { type: "text", text: { value: text } }`)
  - `--markdown <text>` (maps to `markdown`)
  - `--data <inline|@file|->` (exact `createObjectFromUrlBodySchema` JSON body)

**Conflict detection and input normalization for nested & renamed convenience flags:**
- Add an optional `normalizeInput({ args, flags, defaults, data })` hook to `CommandDefinition` (`src/cli/command.ts`, invoked in `src/cli/program.ts` before `validateInput`).
- Because `normalizeInput` receives explicit CLI `flags` separately from parsed `--data` JSON (`data`):
  - Each command's Zod `input` schema stays purely the API request body shape (plus positional args), so `capacities schema` never exposes CLI-only keys (`title`, `collection`, `description`) as API body fields, and passing non-API top-level keys inside `--data` (for example `{"structureId":"RootPage","title":"Hello"}`) is never silently converted into `properties.title`.
  - Top-level conflicts (`--structure-id` vs `structureId`, `<id>` vs `id`, `[url]` vs `url`, `--markdown` vs `markdown`) are checked via `mergeBody` before Zod validation.
  - Renamed and nested conflicts (`--collection` vs `collections`, `--title` vs `properties.title`, `--description` vs `properties.description`) are also checked in `normalizeInput` before `validateInput`, so they consistently fail with `usage_error` (exit code 2) naming the conflicting field even if sibling fields are missing or malformed.
  - Non-conflicting sibling properties merge cleanly: if `--title` is passed alongside `--data '{"properties":{"author":...}}'`, both `author` and `title` are preserved in the merged `properties` object. If `data.properties` is non-object (malformed), it is left untouched so `validateInput` reports `invalid_input` on `properties`.
  - Note on Commander repeatable options: `addOptionToCommand` in `src/cli/program.ts` supports optional `repeatable?: boolean` on `OptionMetadata` using Commander's `(value, previous) => [...(previous ?? []), value]` collector with no default so `getOptionValueSource` stays `"cli"` only when passed.

### 5. Mutation output shapes and `changed` field

**Decision:** Per `cli-output` ("A command that can modify data SHALL include a boolean `changed` field in its JSON result"):
- `object get`: returns `getObjectResponseSchema` directly (read-only, exact API fields).
- `object create`, `object update`, `object create-url`: output schema is `getObjectResponseSchema.extend({ changed: z.boolean() })`, returning `{ ...apiObject, changed: true }`.
  - Placing `changed: true` after `...raw` guarantees an unexpected API field named `changed` can never overwrite the CLI-owned boolean.
  - If `CapacitiesHttpClient.callRoute` encounters a `response_schema_mismatch` and returns a non-object JSON value (`null`, array, or primitive), wrap it as `{ changed: true, data: raw }` so stdout still satisfies `"changed": true` while preserving the raw payload.
- `object delete`: output schema is `z.object({ changed: z.boolean(), id: z.uuid(), hardDelete: z.boolean() })`, returning `{ changed: true, id: input.id, hardDelete: input.hard === true }`.
- `--fields` works against these declared output schemas automatically via `assertFieldPathsExist` + `selectFields`. Note: because `getObjectResponseSchema` uses `z.record(z.string(), ...)` for `properties` and `blocks`, `z.toJSONSchema` emits `additionalProperties: { ... }`, so `--fields id,structureId,properties.title` is already supported by `src/core/fields.ts` (and prototype-pollution keys remain blocked).

### 6. `--pretty` rendering and terminal safety

**Decision:**
- All text renderers (`renderText`) receive values already sanitized by `Output.result` (`sanitizeTerminalValue`), which strips ANSI/OSC/control sequences from untrusted API strings before rendering.
- `renderObjectText(data, style, headerLabel?)` formats key metadata with `formatFields`: ID, Structure, Title (extracted safely from `properties.title` if present), Collections count, and a concise formatted summary of properties (and block/file counts when present).
- Always guard `renderText` with `safeParse` (just like `src/commands/space/index.ts`) so a `response_schema_mismatch` payload never crashes `--pretty` and falls back to `JSON.stringify(data, null, 2)`.

### 7. Security, Redaction, and Cross-Platform Notes

- **Identifier hardening:** Every UUID and structure ID (`<id>`, `--structure-id`, `--collection`, `structureId` in `--data`, `collections[]` in `--data`) is validated through `identifier(...)` from `src/core/input.ts` before any request, blocking `..`, `/`, `\`, `?`, `#`, `%`, whitespace, and control/bidi characters.
- **Secret redaction:** Every handler calls `context.output.registerSecret(token)` immediately after resolving the token; `--dry-run` skips `requireToken` completely and redacts the `Authorization` header.
- **No live API calls in tests:** All e2e tests run against `test/e2e/fake-server.ts` with `CAPACITIES_API_URL` and `CAPACITIES_NO_KEYCHAIN=1`.
- **Cross-platform (macOS, Linux, Windows):**
  - `--data @file` tests use `node:os` `tmpdir()` and `node:path` `join(...)` (cleaned up in `afterEach`).
  - `confirmDestructiveAction` already quotes POSIX and PowerShell `nextSteps` and provides platform-independent `details.argv`.
  - No shell-specific assumptions in command code or tests.

## Risks / Trade-offs

- **Risk:** `z.toJSONSchema` on `getObjectResponseSchema` / `createObjectBodySchema` contains recursive `z.lazy` schemas (`apiBlockSchema` / `writableApiBlockSchema`) from `@capacities/api`.
  - **Mitigation:** Verify in unit and e2e tests that `capacities schema` and `capacities schema object create` / `get` / `update` / `create-url` serialize deterministically without throwing or producing non-deterministic `$defs` ordering, and that `assertFieldPathsExist` works cleanly with `$ref` / recursive schemas (inspect `src/core/fields.ts` for any infinite recursion on self-referential `$ref` during `listFieldPaths` or `schemaHasPath`!).
  - **Important check:** Look closely at `src/core/fields.ts`! `apiBlockSchema` is recursive (`blocks: apiBlockSchema[]`, `columns: apiBlockSchema[][]`). In `src/core/fields.ts`:
    - `listFieldPaths` stops at `MAX_LISTED_DEPTH = 2`, which prevents infinite recursion on cyclic `$ref`s.
    - `schemaHasPath` advances one segment per call (`[head, ...rest]`), which terminates in `segments.length` steps.
    - We will explicitly test `--fields` (both valid and unknown paths, including `blocks.notes` and `nope`) against `object get` to confirm zero infinite recursion and accurate `available` field listings.
- **Risk:** `patchObjectBodySchema` in `@capacities/api` types `id` as `z.string().min(1)` (looser than `z.uuid()`).
  - **Mitigation:** Wrap `id` with `identifier(z.uuid())` in `object update` (matching Issue #6's UUID expectation and `getObjectParamsSchema` / `deleteObjectParamsSchema`) so path traversal or malformed IDs are rejected locally.
- **Risk:** `CapacitiesHttpClient.request` strips body on `DELETE` (`method !== "DELETE"`), which matches `DELETE /object?id=...&hardDelete=...` (query params only).
  - **Mitigation:** Pass `id` and optional `hardDelete: true` via `options.query` in `client.callRoute(API_ROUTES.objectDelete, { query: ... })`.
