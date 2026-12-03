# blocks Specification

## Purpose

Lets callers append structured blocks or Markdown to Capacities objects and daily notes, update individual blocks, and delete individual blocks with schema validation, offline dry-run previews, and confirmation guards.

## Requirements

### Requirement: Append blocks or Markdown to an object
`capacities blocks append [id]` SHALL send `POST /blocks/append` and return `"changed": true` alongside the updated object fields.
It SHALL be a `write`, non-idempotent command accepting `--data <inline|@file|->` and convenience flags (`--property-id`, `--parent-block-id`, `--position`, `--after-block`, literal `--markdown`, `--file`), enforcing identifier hardening, conflict checks, `blocks`/`markdown` mutual exclusion, offline `--dry-run`, and whiteboard caveats in help and `schema`.

#### Scenario: Append literal Markdown with positional object ID
- **WHEN** `capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --markdown "@mention - note"` runs with a valid token
- **THEN** the CLI sends `POST /blocks/append` with `{"id":"7d2e7f8a-4c3b-4e1d-9f0a-123456789abc","markdown":"@mention - note"}` without treating the leading `@` as a file path
- **AND** stdout contains `"changed": true` along with the updated object fields

#### Scenario: Append Markdown from file or standard input
- **WHEN** `capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --file note.md` or `capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --file -` runs with UTF-8 Markdown content
- **THEN** the CLI sends `POST /blocks/append` with the file or standard input text as `markdown`
- **AND** stdout contains `"changed": true` and the updated object fields

#### Scenario: Append structured blocks with --data and positioning options
- **WHEN** `capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --property-id notes --parent-block-id 0742d198-776c-4329-8524-9f320908d425 --position start --data '{"blocks":[{"type":"TextBlock","tokens":[{"type":"TextToken","text":"New paragraph","style":{}}],"hierarchy":{"key":"Base","val":0}}]}'` runs with a valid token
- **THEN** the CLI sends `POST /blocks/append` with `id`, `propertyId`, `parentBlockId`, `position: {"type":"start"}`, and `blocks`
- **AND** stdout contains `"changed": true` and the updated object fields

#### Scenario: Append after a sibling block via --after-block
- **WHEN** `capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --after-block 0742d198-776c-4329-8524-9f320908d425 --markdown "Follow-up"` runs with a valid token
- **THEN** the CLI sends `POST /blocks/append` with `position: {"type":"after_block","after_block":{"id":"0742d198-776c-4329-8524-9f320908d425"}}`

#### Scenario: Append with full raw JSON payload via --data only
- **WHEN** `capacities blocks append --data '{"id":"7d2e7f8a-4c3b-4e1d-9f0a-123456789abc","position":{"type":"end"},"markdown":"Hello"}'` runs with a valid token
- **THEN** the CLI sends `POST /blocks/append` with that JSON body and returns `"changed": true` with the updated object

#### Scenario: Mutual exclusion of blocks and markdown validated locally
- **WHEN** `capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --markdown "Hello" --data '{"blocks":[{"type":"HorizontalLineBlock"}]}'` or `capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc` (neither `blocks` nor `markdown`) runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Conflicting flags and --data or double stdin rejected locally
- **WHEN** `capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --markdown "A" --file note.md`, `capacities blocks append --data - --file -`, `capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --position start --after-block 0742d198-776c-4329-8524-9f320908d425 --markdown "A"`, `capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --position after_block --markdown "A"`, or any convenience flag/positional duplicating a field in `--data` runs
- **THEN** no API request is sent and standard input is not read twice
- **AND** the command fails with `usage_error` (exit code 2) naming the conflicting field or option

#### Scenario: Invalid position value or unsafe identifier rejected locally
- **WHEN** `capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --position middle --markdown "A"` or `capacities blocks append ../bad --markdown "A"` or `capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --property-id "bad/id" --markdown "A"` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2 (listing `start`, `end`, and `after_block` for an invalid `--position`)

#### Scenario: Unreadable Markdown file fails locally
- **WHEN** `capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --file /nonexistent/note.md` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Append dry run works offline without a token
- **WHEN** `capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --markdown "Preview" --dry-run` runs with no token
- **THEN** no API request is sent
- **AND** stdout contains `"dryRun": true` and the `POST /blocks/append` request method, URL, body, and redacted authorization header

#### Scenario: Pretty output, field selection, and API errors
- **WHEN** `capacities blocks append` runs with `--pretty`, `--fields changed,id`, HTTP 404, HTTP 401, or HTTP 429
- **THEN** `--pretty` renders a readable summary without ANSI escape sequences when piped
- **AND** `--fields` projects only requested fields and rejects unknown fields with `usage_error` (exit code 2)
- **AND** HTTP 404 reports `not_found` (exit code 4), HTTP 401 reports `not_authenticated` (exit code 3) without leaking the token, and HTTP 429 reports `rate_limited` (exit code 5, `retryable: true`, `details.retryAfterSeconds`) without retrying

### Requirement: Append blocks or Markdown to a daily note
`capacities blocks daily-note-append` SHALL send `POST /blocks/daily-note/append` and handle an empty HTTP 200 OK response without `api_error` or `response_schema_mismatch`, returning `{"changed":true,"queued":true,"date":<iso8601|null>,"noTimeStamp":<boolean>}`.
It SHALL be a `write`, non-idempotent command accepting `--data <inline|@file|->`, `--date`, `--no-timestamp`, literal `--markdown`, and `--file`, validating conflicts, `blocks`/`markdown` mutual exclusion, and offline `--dry-run`.

#### Scenario: Append Markdown to today's daily note with empty 200 OK
- **WHEN** `capacities blocks daily-note-append --markdown "Daily standup notes"` runs with a valid token and the API responds with HTTP 200 and an empty body
- **THEN** the CLI sends `POST /blocks/daily-note/append` with `{"markdown":"Daily standup notes"}`
- **AND** stderr is empty (no `api_error` and no `response_schema_mismatch` warning)
- **AND** stdout contains `{"changed":true,"queued":true,"date":null,"noTimeStamp":false}`

#### Scenario: Append to a specific date without timestamp heading
- **WHEN** `capacities blocks daily-note-append --date 2026-04-01T00:00:00.000Z --no-timestamp --file daily.md` runs with a valid token and the API responds with HTTP 200 and an empty body
- **THEN** the CLI sends `POST /blocks/daily-note/append` with `date`, `noTimeStamp: true`, and `markdown` read from `daily.md`
- **AND** stdout contains `{"changed":true,"queued":true,"date":"2026-04-01T00:00:00.000Z","noTimeStamp":true}`

#### Scenario: Append structured blocks to daily note with --data
- **WHEN** `capacities blocks daily-note-append --data '{"blocks":[{"type":"TextBlock","tokens":[{"type":"TextToken","text":"My note","style":{}}],"hierarchy":{"key":"Base","val":0}}]}'` runs with a valid token
- **THEN** the CLI sends `POST /blocks/daily-note/append` with that JSON body
- **AND** stdout contains `{"changed":true,"queued":true,"date":null,"noTimeStamp":false}`

#### Scenario: Mutual exclusion of blocks and markdown validated locally
- **WHEN** `capacities blocks daily-note-append --data '{"blocks":[{"type":"HorizontalLineBlock"}],"markdown":"Both"}'` or `capacities blocks daily-note-append` (neither `blocks` nor `markdown`) runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Conflicting convenience flags with --data or double stdin rejected locally
- **WHEN** `capacities blocks daily-note-append --no-timestamp --data '{"noTimeStamp":false,"markdown":"Hi"}'`, `capacities blocks daily-note-append --date 2026-04-01T00:00:00.000Z --data '{"date":"2026-04-02T00:00:00.000Z","markdown":"Hi"}'`, `capacities blocks daily-note-append --markdown "A" --file daily.md`, or `capacities blocks daily-note-append --data - --file -` runs
- **THEN** no API request is sent
- **AND** the command fails with `usage_error` (exit code 2) naming the conflicting field or option

#### Scenario: Daily note append dry run works offline without a token
- **WHEN** `capacities blocks daily-note-append --markdown "Preview" --no-timestamp --dry-run` runs with no token
- **THEN** no API request is sent
- **AND** stdout contains `"dryRun": true` and the `POST /blocks/daily-note/append` request with `noTimeStamp: true` and redacted authorization header

#### Scenario: Daily note append pretty output and field selection
- **WHEN** `capacities blocks daily-note-append --markdown "Note" --pretty` or `capacities blocks daily-note-append --markdown "Note" --fields changed,queued` runs
- **THEN** `--pretty` states that the daily note append was queued along with date and timestamp settings without ANSI escape sequences when piped
- **AND** `--fields changed,queued` returns `{"changed":true,"queued":true}` and an unknown field fails with `usage_error` (exit code 2)

### Requirement: Update a single block
`capacities blocks update [id] [blockId]` SHALL send `PATCH /blocks/block` and return a JSON object containing `"changed": true` alongside the API's updated object fields.
It SHALL be a `write`, idempotent command accepting `--data <inline|@file|->` and convenience options (`--property-id <id>`, `--text <text>`), validating identifier hardening, flag conflicts, and block schema locally before sending any request, and supporting offline `--dry-run` without credentials.

#### Scenario: Update block using positional IDs and --data
- **WHEN** `capacities blocks update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc 0742d198-776c-4329-8524-9f320908d425 --data '{"block":{"type":"TextBlock","tokens":[{"type":"TextToken","text":"Updated text","style":{}}],"hierarchy":{"key":"Base","val":0}}}'` runs with a valid token
- **THEN** the CLI sends `PATCH /blocks/block` with `id`, `blockId`, and `block`
- **AND** stdout contains `"changed": true` alongside the updated object fields

#### Scenario: Update block using --text and --property-id convenience flags
- **WHEN** `capacities blocks update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc 0742d198-776c-4329-8524-9f320908d425 --property-id notes --text "Updated text"` runs with a valid token
- **THEN** the CLI sends `PATCH /blocks/block` with `id`, `blockId`, `propertyId: "notes"`, and `block` set to a `TextBlock` containing `"Updated text"`
- **AND** stdout contains `"changed": true` alongside the updated object fields

#### Scenario: Update block using raw API body via --data only
- **WHEN** `capacities blocks update --data '{"id":"7d2e7f8a-4c3b-4e1d-9f0a-123456789abc","blockId":"0742d198-776c-4329-8524-9f320908d425","block":{"type":"HorizontalLineBlock"}}'` runs with a valid token
- **THEN** the CLI sends `PATCH /blocks/block` with that JSON body and returns `"changed": true` with the updated object

#### Scenario: Conflicting positional arguments or flags with --data rejected locally
- **WHEN** `capacities blocks update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc 0742d198-776c-4329-8524-9f320908d425 --text "A" --data '{"block":{"type":"HorizontalLineBlock"}}'` or any invocation duplicating `id`, `blockId`, or `propertyId` across flags/arguments and `--data` runs
- **THEN** no API request is sent
- **AND** the command fails with `usage_error` (exit code 2) naming the conflicting field

#### Scenario: Invalid block payload or unsafe identifier rejected locally
- **WHEN** `capacities blocks update ../bad 0742d198-776c-4329-8524-9f320908d425 --text "Hi"`, `capacities blocks update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc "../bad" --text "Hi"`, or `capacities blocks update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc 0742d198-776c-4329-8524-9f320908d425 --data '{"block":{"type":"UnknownBlock"}}'` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Update block dry run works offline without a token
- **WHEN** `capacities blocks update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc 0742d198-776c-4329-8524-9f320908d425 --text "Preview" --dry-run` runs with no token
- **THEN** no API request is sent
- **AND** stdout contains `"dryRun": true` and the `PATCH /blocks/block` request details with redacted authorization header

#### Scenario: Update block pretty output, field selection, and 404 handling
- **WHEN** `capacities blocks update` runs with `--pretty`, `--fields changed,id`, or receives HTTP 404
- **THEN** `--pretty` renders a readable summary without ANSI escape sequences when piped
- **AND** `--fields` projects only requested fields and rejects unknown fields with `usage_error` (exit code 2)
- **AND** HTTP 404 reports `not_found` with exit code 4

### Requirement: Delete a single block
`capacities blocks delete <objectId> <blockId>` SHALL send `DELETE /block?objectId=<objectId>&blockId=<blockId>` and return `"changed": true` alongside the updated parent object fields.
It SHALL be a `destructive`, idempotent command hardening both UUID arguments locally, requiring `--yes` (or TTY confirmation, else exit code 9 `confirmation_required`), and supporting offline `--dry-run` without `--yes` or credentials.

#### Scenario: Non-interactive delete without --yes fails with exit code 9
- **WHEN** `capacities blocks delete 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc 0742d198-776c-4329-8524-9f320908d425` runs without a terminal and without `--yes`
- **THEN** no API request is sent
- **AND** stdout is empty and stderr reports `confirmation_required` with exit code 9
- **AND** `error.details.argv` and `error.nextSteps` include the exact command with `--yes`

#### Scenario: Delete block with --yes calls DELETE /block and returns updated object
- **WHEN** `capacities blocks delete 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc 0742d198-776c-4329-8524-9f320908d425 --yes` runs with a valid token
- **THEN** the CLI sends `DELETE /block?objectId=7d2e7f8a-4c3b-4e1d-9f0a-123456789abc&blockId=0742d198-776c-4329-8524-9f320908d425`
- **AND** stdout contains `"changed": true` alongside the updated parent object fields

#### Scenario: Delete block dry run succeeds offline without --yes or token
- **WHEN** `capacities blocks delete 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc 0742d198-776c-4329-8524-9f320908d425 --dry-run` runs with no token and no `--yes`
- **THEN** no API request is sent
- **AND** stdout contains `"dryRun": true` and the `DELETE` request URL `/block?objectId=7d2e7f8a-4c3b-4e1d-9f0a-123456789abc&blockId=0742d198-776c-4329-8524-9f320908d425` with redacted authorization header

#### Scenario: Unsafe or non-UUID objectId or blockId rejected locally
- **WHEN** `capacities blocks delete ../bad 0742d198-776c-4329-8524-9f320908d425 --yes` or `capacities blocks delete 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc not-a-uuid --yes` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Delete block pretty output, field selection, and 404 handling
- **WHEN** `capacities blocks delete` runs with `--yes --pretty`, `--yes --fields changed,id`, or receives HTTP 404
- **THEN** `--pretty` renders a readable summary without ANSI escape sequences when piped
- **AND** `--fields` projects only requested fields and rejects unknown fields with `usage_error` (exit code 2)
- **AND** HTTP 404 reports `not_found` with exit code 4

### Requirement: Block mutation response schema mismatch preserves changed
When `blocks append`, `blocks update`, or `blocks delete` receives valid JSON that does not match the bundled SDK object schema, the CLI SHALL emit a `response_schema_mismatch` warning to stderr and SHALL still report `"changed": true` on stdout without letting the API payload overwrite `changed`.
Non-object JSON payloads SHALL be wrapped as `{"changed":true,"data":<raw>}`, and `--pretty` SHALL fall back to formatted JSON instead of failing.

#### Scenario: Mismatched object payload preserves raw fields and CLI changed flag
- **WHEN** `blocks append`, `blocks update`, or `blocks delete` receives HTTP 200 with `{"id":"not-a-uuid","changed":false,"futureField":1}`
- **THEN** stderr contains a `response_schema_mismatch` warning
- **AND** stdout contains `{"id":"not-a-uuid","changed":true,"futureField":1}`

#### Scenario: Mismatched non-object payload wrapped with changed true
- **WHEN** `blocks append`, `blocks update`, or `blocks delete` receives HTTP 200 with `null` or `["unexpected"]`
- **THEN** stderr contains a `response_schema_mismatch` warning
- **AND** stdout contains `{"changed":true,"data":null}` or `{"changed":true,"data":["unexpected"]}`

### Requirement: Discoverable blocks command group
`capacities schema` SHALL expose the `"blocks"` group and sorted entries for `blocks append`, `blocks daily-note-append`, `blocks delete`, and `blocks update` offline with accurate effects, idempotency, options, and JSON Schemas.

#### Scenario: Schema manifest lists blocks group and subcommands
- **WHEN** `capacities schema` runs offline without a token
- **THEN** `groups` includes `"blocks"`
- **AND** `commands` includes `blocks append` (`write`, non-idempotent), `blocks daily-note-append` (`write`, non-idempotent), `blocks delete` (`destructive`, idempotent, with `--yes`), and `blocks update` (`write`, idempotent)
