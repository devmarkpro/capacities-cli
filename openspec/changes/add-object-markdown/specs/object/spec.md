# Spec Delta

## MODIFIED Requirements

### Requirement: Mutation response schema mismatch preserves changed
When `object create`, `object update`, `object create-url`, `object markdown create`, or `object markdown update` receives valid JSON that does not match the bundled SDK object schema, the CLI SHALL emit a `response_schema_mismatch` warning to stderr and still report `"changed": true` on stdout without letting the API payload overwrite `changed`.
Non-object JSON payloads (such as `null`, arrays, or primitives) SHALL be wrapped as `{"changed":true,"data":<raw>}`.

#### Scenario: Mismatched object payload preserves raw fields and CLI changed flag
- **WHEN** `capacities object create` receives HTTP 200 with `{"id":"not-a-uuid","changed":false,"futureField":1}`
- **THEN** stderr contains a `response_schema_mismatch` warning
- **AND** stdout contains `{"id":"not-a-uuid","changed":true,"futureField":1}`

#### Scenario: Mismatched non-object payload wrapped with changed true
- **WHEN** `capacities object update` receives HTTP 200 with `null` or `["unexpected"]`
- **THEN** stderr contains a `response_schema_mismatch` warning
- **AND** stdout contains `{"changed":true,"data":null}` or `{"changed":true,"data":["unexpected"]}`

#### Scenario: Mismatched Markdown mutation payload preserves changed true
- **WHEN** `capacities object markdown create` or `capacities object markdown update` receives HTTP 200 with `{"id":"not-a-uuid","changed":false,"futureField":1}`
- **THEN** stderr contains a `response_schema_mismatch` warning
- **AND** stdout contains `{"id":"not-a-uuid","changed":true,"futureField":1}`

## ADDED Requirements

### Requirement: Export an object as Markdown
`capacities object markdown get <id>` SHALL fetch an object as Markdown via `GET /object/markdown?id=<id>` and return the API JSON (`id`, `structureId`, `markdown`) by default.
It SHALL be a `read`, idempotent command that hardens `<id>` as a UUID locally.
In `--pretty` mode, stdout SHALL print the sanitized Markdown directly without prepending metadata headers or ANSI escape sequences when piped, falling back to formatted JSON on schema mismatch.

#### Scenario: Export object as Markdown JSON
- **WHEN** `capacities object markdown get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --json` runs with a valid token
- **THEN** the CLI sends `GET /object/markdown?id=7d2e7f8a-4c3b-4e1d-9f0a-123456789abc`
- **AND** stdout contains the JSON object with `id`, `structureId`, and `markdown`

#### Scenario: Export object as Markdown in --pretty mode
- **WHEN** `capacities object markdown get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --pretty` runs with piped stdout
- **THEN** stdout contains only the sanitized Markdown content (preserving YAML frontmatter when present) without prepended metadata headers
- **AND** stdout contains no ANSI or VT terminal escape sequences

#### Scenario: Select Markdown export fields
- **WHEN** `capacities object markdown get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --fields id,markdown` runs
- **THEN** stdout contains only `id` and `markdown`
- **AND** running with `--fields nope` fails before sending any request with `usage_error` (exit code 2) listing available fields

#### Scenario: Invalid object ID rejected locally on Markdown export
- **WHEN** `capacities object markdown get ../space`, a control-character ID, or `not-a-uuid` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Exported Markdown object not found
- **WHEN** `capacities object markdown get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc` receives HTTP 404 with `cap_not_found`
- **THEN** stdout is empty and stderr reports `not_found` with exit code 4

#### Scenario: Invalid token redacted on Markdown export failure
- **WHEN** `capacities object markdown get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc` fails HTTP 401 while using `cap-api-secret-markdown-token`
- **THEN** stdout is empty and stderr reports `not_authenticated` with exit code 3
- **AND** stderr does not contain `secret-markdown-token`

#### Scenario: Rate limit reported without retry on Markdown export
- **WHEN** `capacities object markdown get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc` receives HTTP 429 with `RateLimit: limit=30, remaining=0, reset=42`
- **THEN** the CLI sends the request exactly once
- **AND** stderr reports `rate_limited` with exit code 5, `retryable: true`, and `details.retryAfterSeconds: 42`

#### Scenario: Schema mismatch on Markdown export falls back gracefully in --pretty mode
- **WHEN** `capacities object markdown get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --pretty` receives HTTP 200 with `{"id":"not-a-uuid","unexpected":true}`
- **THEN** stderr contains a `response_schema_mismatch` warning
- **AND** stdout prints formatted JSON without crashing

### Requirement: Create an object from Markdown
`capacities object markdown create` SHALL send `POST /object/markdown` with `structureId` and `markdown` and return `"changed": true` alongside the created object fields.
It SHALL be a `write`, non-idempotent command accepting `--data <inline|@file|->`, `--structure-id <id>`, literal `--markdown <text>`, and `--file <path>` (or `-` for stdin).
It SHALL validate input locally before any request and support offline `--dry-run` without credentials.

#### Scenario: Create object with --structure-id and literal --markdown
- **WHEN** `capacities object markdown create --structure-id RootPage --markdown "@literal heading"` runs with a valid token
- **THEN** the CLI sends `POST /object/markdown` with `structureId: "RootPage"` and literal `markdown: "@literal heading"`
- **AND** stdout contains `"changed": true` and the created object fields

#### Scenario: Create object from Markdown file or stdin via --file
- **WHEN** `capacities object markdown create --structure-id RootPage --file note.md` or `--file -` with piped Markdown runs with a valid token
- **THEN** the CLI reads the UTF-8 Markdown from the file or standard input and sends `POST /object/markdown`
- **AND** stdout contains `"changed": true` and the created object fields

#### Scenario: Create object from Markdown with --data
- **WHEN** `capacities object markdown create --data` runs with inline JSON, `@file`, or `-` on standard input
- **THEN** the CLI sends `POST /object/markdown` with that payload
- **AND** stdout contains `"changed": true` and the created object fields

#### Scenario: Create object from Markdown pretty output and field selection
- **WHEN** `capacities object markdown create --structure-id RootPage --markdown "# Title" --pretty` runs when piped
- **THEN** stdout renders a readable created-object summary without ANSI escape sequences
- **AND** running with `--fields changed,id,structureId` limits JSON stdout to those fields

#### Scenario: Conflicting inputs rejected on Markdown create
- **WHEN** `capacities object markdown create` sets both `--markdown` and `--file`, sets `--structure-id` alongside `structureId` in `--data`, sets `--markdown` or `--file` alongside `markdown` in `--data`, or sets `--data -` alongside `--file -`
- **THEN** no API request is sent
- **AND** the command fails with `usage_error` (exit code 2) naming the conflicting field or stdin conflict

#### Scenario: Unreadable or missing --file rejected locally on Markdown create
- **WHEN** `capacities object markdown create --structure-id RootPage --file missing-note.md` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Invalid structure ID or missing required fields rejected locally on Markdown create
- **WHEN** `capacities object markdown create --structure-id ../bad --markdown "# Hi"` or `capacities object markdown create --data '{}'` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Create object from Markdown dry run works offline without a token
- **WHEN** `capacities object markdown create --structure-id RootPage --markdown "# Preview" --dry-run` runs with no token
- **THEN** no API request is sent
- **AND** stdout contains `"dryRun": true` and the `POST /object/markdown` request preview with a redacted Authorization header

#### Scenario: Creation quota reached on Markdown create
- **WHEN** `capacities object markdown create` receives HTTP 402 with `cap_object_creation_quota_reached`
- **THEN** stdout is empty and stderr reports `quota_reached` with exit code 6

#### Scenario: Rate limit reported without retry on Markdown create
- **WHEN** `capacities object markdown create` receives HTTP 429 with `RateLimit: limit=30, remaining=0, reset=19`
- **THEN** the CLI sends the request exactly once
- **AND** stderr reports `rate_limited` with exit code 5, `retryable: true`, and `details.retryAfterSeconds: 19`

### Requirement: Update object properties from Markdown frontmatter
`capacities object markdown update <id>` SHALL send `PATCH /object/markdown` with `id` and `markdown` and return `"changed": true` with the updated object.
It SHALL be a `write`, idempotent command hardening `<id>` as a UUID, accepting `--data`, literal `--markdown`, and `--file <path>` (or `-` for stdin), and supporting offline `--dry-run`.
Help and schema descriptions SHALL note that body content after frontmatter is ignored and whiteboards only update `title` and `tags`.

#### Scenario: Update object frontmatter with --markdown
- **WHEN** `capacities object markdown update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --markdown $'---\ndescription: Updated\n---\n'` runs with a valid token
- **THEN** the CLI sends `PATCH /object/markdown` with `id` and `markdown`
- **AND** stdout contains `"changed": true` and the updated object fields

#### Scenario: Update object frontmatter from --file or stdin
- **WHEN** `capacities object markdown update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --file frontmatter.md` or `--file -` with piped Markdown runs with a valid token
- **THEN** the CLI reads UTF-8 Markdown from the file or standard input and sends `PATCH /object/markdown`
- **AND** stdout contains `"changed": true` and the updated object fields

#### Scenario: Update object frontmatter with --data
- **WHEN** `capacities object markdown update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --data` runs with inline JSON, `@file`, or `-` on standard input
- **THEN** the CLI sends `PATCH /object/markdown` with `id` and `markdown`
- **AND** stdout contains `"changed": true` and the updated object fields

#### Scenario: Update object frontmatter pretty output and field selection
- **WHEN** `capacities object markdown update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --markdown "---\ntitle: New\n---" --pretty` runs when piped
- **THEN** stdout renders a readable updated-object summary without ANSI escape sequences
- **AND** running with `--fields changed,id,properties.title` limits JSON stdout to those fields

#### Scenario: Help and schema document ignored body and whiteboard behavior
- **WHEN** `capacities object markdown update --help` or `capacities schema object markdown update` runs
- **THEN** the description states that body content after YAML frontmatter is ignored
- **AND** it states that on whiteboards only `title` and `tags` are updated

#### Scenario: Conflicting ID, Markdown, or stdin inputs rejected on Markdown update
- **WHEN** `capacities object markdown update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc` receives `id` in `--data`, sets both `--markdown` and `--file`, sets `--markdown` or `--file` alongside `markdown` in `--data`, or sets `--data -` alongside `--file -`
- **THEN** no API request is sent
- **AND** the command fails with `usage_error` (exit code 2) naming the conflicting field or stdin conflict

#### Scenario: Invalid object ID, missing markdown, or unreadable file rejected locally on Markdown update
- **WHEN** `capacities object markdown update ../space --markdown "---\n---"`, `capacities object markdown update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc`, or `capacities object markdown update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --file missing.md` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Update object frontmatter dry run works offline without a token
- **WHEN** `capacities object markdown update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --markdown "---\ndescription: Preview\n---" --dry-run` runs with no token
- **THEN** no API request is sent
- **AND** stdout contains `"dryRun": true` and the `PATCH /object/markdown` request preview with a redacted Authorization header

#### Scenario: Update target object not found
- **WHEN** `capacities object markdown update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --markdown "---\ndescription: Missing\n---"` receives HTTP 404 with `cap_not_found`
- **THEN** stdout is empty and stderr reports `not_found` with exit code 4
