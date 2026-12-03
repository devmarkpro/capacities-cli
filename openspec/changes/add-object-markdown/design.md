# Design

## Context

See `proposal.md` for motivation and scope (`Issue #8`).
`capacities-cli` already implements the `object` group (`get`, `create`, `update`, `delete`, `create-url`) through `defineCommand` (`src/cli/program.ts`), `CapacitiesHttpClient` (`src/api/client.ts`), and `API_ROUTES` (`src/api/routes.ts`).

The three Markdown endpoints under `/object/markdown` reuse those shared transport and mutation patterns, with two additions: multi-segment command routing (`object markdown ...`) and loading raw Markdown from a local file or standard input via `--file <path|->` without colliding with `--markdown <text>` or `--data <inline|@file|->`.

## Goals / Non-Goals

**Goals:**
- Implement `object markdown get`, `object markdown create`, and `object markdown update` through the shared `defineCommand` pipeline and `CapacitiesHttpClient.callRoute`.
- Ground all request and response schemas in `@capacities/api` (`getObjectMarkdownParamsSchema`, `objectMarkdownResponseSchema`, `createObjectMarkdownBodySchema`, `updateObjectMarkdownBodySchema`, `getObjectResponseSchema`, `publicApiStructureIdSchema`).
- Keep CLI `--file <path|->` input out of the API body JSON Schema in `capacities schema` while failing fast on conflicts before reading files or stdin a second time.
- Preserve agent contract rules (`cli-output`, `cli-errors`, `cli-input`, `cli-discovery`) across macOS, Linux, and Windows.

**Non-Goals:**
- Changing global `cli-output`, `cli-errors`, `cli-input`, or `cli-discovery` specs.
- Converting JSON object properties or blocks into Markdown locally on the client (the Capacities API handles Markdown rendering and frontmatter parsing).
- Adding multipart media upload or block editing commands (separate issues).

## Decisions

### 1. Subgroup layout and command discovery (`object markdown`)

**Decision:** Place the three command definitions in `src/commands/object/markdown.ts`, export them as part of `OBJECT_COMMANDS` in `src/commands/object/index.ts`, and add `"object markdown"` to `GROUP_SUMMARIES` in `src/commands/index.ts`. Share `API_ENVIRONMENT`, `createApiClient`, `attachChangedFlag`, `mutatedObjectOutputSchema`, `renderObjectText`, `uuidIdentifierSchema`, and `structureIdentifierSchema` from `src/commands/object/index.ts` (or a small shared module if cleaner).

`buildProgram` and `buildSchemaManifest` already create nested Commander subcommands and group summaries from multi-segment paths such as `["object", "markdown", "get"]`. Keeping all `object` commands together avoids duplicating object formatting and mutation helpers.

**Alternatives considered:**
- Adding a separate top-level `markdown` command group: Splits object operations across top-level groups and diverges from the `/object/markdown` API namespace specified in `Issue #8`.

### 2. SDK routes, fixtures, and API drift baseline

**Decision:** Register three routes in `src/api/routes.ts`:
- `objectMarkdownGet`: `GET /object/markdown` with `objectMarkdownResponseSchema`
- `objectMarkdownCreate`: `POST /object/markdown` with `getObjectResponseSchema`
- `objectMarkdownUpdate`: `PATCH /object/markdown` with `getObjectResponseSchema`

Add three SDK-validated fixtures in `test/fixtures/api.ts` (`OBJECT_MARKDOWN_FIXTURE`, `CREATED_OBJECT_MARKDOWN_FIXTURE`, `UPDATED_OBJECT_MARKDOWN_FIXTURE`), serve them in `test/e2e/fake-server.ts`, bind all three in `FIXTURE_BINDINGS` (`scripts/check-api-drift.ts`), and refresh `scripts/api-sdk-baseline.json` with `bun run scripts/check-api-drift.ts --write-baseline`.

**Alternatives considered:**
- Reusing `CREATED_OBJECT_FIXTURE` and `UPDATED_OBJECT_FIXTURE` for Markdown mutations: Dedicated fixtures let e2e assertions verify Markdown-specific titles and properties directly against the fake server while staying 100% aligned with `check-api-drift.ts`.

### 3. Shared pipeline extension: async `normalizeInput`, lazy `readData`, and `readFileOrStdin`

**Decision:** Extend the shared `defineCommand` pipeline minimally rather than bypassing `defineCommand` or reading files inside `run` (which would delay validation and pollute `input` schemas with CLI-only `--file` fields):
- In `src/cli/command.ts`, allow `CommandDefinition.normalizeInput` to return `Record<string, unknown> | Promise<Record<string, unknown>>`, and provide `dataSource?: string` (the raw `--data` string when provided), lazy `readData?: () => Promise<unknown>`, and `runtime: Pick<Runtime, "stdin" | "readFile">` on `RawCommandInput` (replacing eager `data?: unknown` so flag conflicts can fail before touching stdin or files).
- In `src/cli/program.ts`, defer `readDataOption(...)` behind `readData`, `await` `def.normalizeInput(...)`, and update `normalizeObjectMutationInput` in `src/commands/object/index.ts` to `await raw.readData()`.
- In `src/core/input.ts`, add `readFileOrStdin(value, stdin, readFile, optionName)` to read raw UTF-8 text from a file path or `stdin.readAll()` when `value === "-"`, throwing `CliError("invalid_input", ...)` on read errors.

In `normalizeMarkdownMutationInput` (used by `object markdown create` and `object markdown update <id>`):
1. Check `flags.markdown !== undefined && flags.file !== undefined` first and fail with `usage_error` naming `markdown` before reading `--data` or `--file`.
2. Check `hasFileFlag && raw.dataSource === "-" && raw.flags.file === "-"` next and fail with `usage_error` stating that `--data -` and `--file -` cannot both read from standard input, before calling `raw.readData()`.
3. Merge `args` and top-level `flags` (`structureId` for `create`, `id` for `update`, and `markdown` when `--markdown` is set) with `await raw.readData()` via `mergeBody` when `--data` is present, so malformed non-object `--data` or top-level field conflicts (`structureId`, `id`, `markdown`) fail before touching `--file`.
4. If `flags.file !== undefined`, check `Object.hasOwn(base, "markdown")` and fail with `usage_error` naming `markdown` before reading `--file`, then read UTF-8 Markdown via `readFileOrStdin(flags.file, raw.runtime.stdin, raw.runtime.readFile, "--file")` and assign it to `base.markdown`.

Because `--markdown <text>` passes straight through `flags.markdown` without file expansion, leading `@` or `-` characters in inline Markdown work literally. Because `file` is resolved into `markdown` inside `normalizeInput`, each command's Zod `input` schema matches the exact API payload (`createObjectMarkdownBodySchema` with hardened `structureId`, and `updateObjectMarkdownBodySchema` with `id: identifier(z.uuid())`).

**Alternatives considered:**
- Reading `--file` inside `run`: Would require adding `file` and making `markdown` optional in the Zod `input` schema, which exposes CLI-only options inside `capacities schema` `inputSchema` and bypasses single-step `validateInput`.
- Supporting `@path` / `-` inside `--markdown`: Ambiguous when Markdown text begins with `@` mentions or YAML frontmatter (`---`) / Markdown list markers (`- item`). Keeping `--markdown` literal and `--file <path|->` explicit matches `object create-url --markdown` and avoids accidental file reads.

### 4. `--pretty` rendering and `CapacitiesHttpClient` usage

**Decision:** All three commands go through `CapacitiesHttpClient.callRoute` with no transport departures:
- `object markdown get`: calls `API_ROUTES.objectMarkdownGet` with `{ query: { id: input.id } }`. In `renderText`, `safeParse` against `objectMarkdownResponseSchema`; when valid, return `parsed.data.markdown` directly with no prepended ID or structure header (`Output.result` sanitizes terminal escapes and ensures one trailing newline). On `response_schema_mismatch`, fall back to `JSON.stringify(data, null, 2)`.
- `object markdown create` and `object markdown update`: call `API_ROUTES.objectMarkdownCreate` / `API_ROUTES.objectMarkdownUpdate`, return `attachChangedFlag(result)` (`{ ...object, changed: true }`, or `{ changed: true, data: raw }` on non-object mismatch), and reuse `renderObjectText(data, style, "Created object" | "Updated object")`.
- Help text and `capacities schema` descriptions on `object markdown update` explicitly state that body content after YAML frontmatter is ignored and that whiteboards only update `title` and `tags`.

**Alternatives considered:**
- Printing `ID` and `Structure` headers above the Markdown in `object markdown get --pretty`: Prepends non-Markdown lines before YAML frontmatter (`---`), breaking clean terminal previews and `.md` redirects (`capacities object markdown get <id> --pretty > note.md`). Callers needing `id` and `structureId` get them from default `--json` output.

### 5. Security, redaction, and cross-platform implications

- Identifier hardening: `<id>` on `get` and `update`, `--structure-id`, and `structureId`/`id` inside `--data` are wrapped with `identifier(...)` from `src/core/input.ts`, blocking `..`, `/`, `\`, `?`, `#`, `%`, whitespace, and control/bidi characters before any request or file read.
- Secret redaction: Handlers call `context.output.registerSecret(token)` immediately after resolving credentials; `--dry-run` skips `requireToken` completely and redacts the `Authorization` header.
- Terminal safety: `Output.result` runs `sanitizeTerminalValue` before `renderText`, stripping ANSI/VT escape sequences and unsafe control characters from untrusted Markdown content while preserving `\n`, `\r`, and `\t`.
- Cross-platform (macOS, Linux, Windows): File loading uses `runtime.readFile` (UTF-8), avoiding shell invocation or line-ending assumptions (`\r\n` and `\n` pass through faithfully inside JSON bodies). Temporary file tests use `node:os` `tmpdir()` and `node:path` `join(...)` with cleanup in `afterEach`.

## Risks / Trade-offs

- Risk: `updateObjectMarkdownBodySchema` in `@capacities/api` types `id` as `z.string().min(1)` rather than `z.uuid()`.
  - Mitigation: Override `id` with `identifier(z.uuid())` in `object markdown update`'s input schema (matching `object update` and `getObjectMarkdownParamsSchema`) so traversal payloads and non-UUID strings fail locally before any request.
- Risk: Combining `--data -` and `--file -` could block on standard input or fail with a JSON parse error when standard input contains non-JSON Markdown or is empty.
  - Mitigation: `src/cli/program.ts` passes a lazy `readData` loader instead of reading `--data` eagerly before `normalizeInput`. Checking `hasMarkdownFlag && hasFileFlag` and `raw.dataSource === "-" && raw.flags.file === "-"` before calling `raw.readData()` rejects conflicting standard-input flags with `usage_error` and zero stdin reads even on non-JSON, empty, or open-idle stdin.
- Risk: `mutatedObjectOutputSchema` contains recursive `apiBlockSchema` fields from `@capacities/api`, which affect `capacities schema` JSON Schema generation and `--fields` validation.
  - Mitigation: Reuse `mutatedObjectOutputSchema` (already validated on `object create` / `object update`) and add e2e tests covering `capacities schema object markdown create|update`, `--fields`, and determinism in `test/e2e/discovery.test.ts` and `test/e2e/object-markdown.test.ts`.
