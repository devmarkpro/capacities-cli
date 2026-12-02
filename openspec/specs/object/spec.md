# object Specification

## Purpose

Lets callers read, create, update, delete, and capture URLs as individual Capacities objects using exact API schemas, ergonomic flags, offline dry-run previews, and confirmation guards for destructive deletion.

## Requirements

### Requirement: Get an object by ID
`capacities object get <id>` SHALL fetch a single object via `GET /object?id=<id>` and return the exact API object fields (`id`, `structureId`, `collections`, `properties`, and optional `blocks` and `files`) in JSON mode.
It SHALL be a `read`, idempotent command and SHALL harden `<id>` as a UUID identifier before sending any request.

#### Scenario: Get object as JSON
- **WHEN** `capacities object get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --json` runs with a valid token
- **THEN** the CLI sends `GET /object?id=7d2e7f8a-4c3b-4e1d-9f0a-123456789abc`
- **AND** stdout contains the JSON object matching the API response

#### Scenario: Get object as text
- **WHEN** `capacities object get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --pretty` runs
- **THEN** stdout displays the object's ID, structure ID, title (when present), collections count, and properties summary in readable text without ANSI escape sequences when piped

#### Scenario: Select object fields
- **WHEN** `capacities object get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --fields id,structureId,properties.title` runs
- **THEN** stdout contains only the selected fields

#### Scenario: Invalid object ID rejected locally
- **WHEN** `capacities object get ../space` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Object not found
- **WHEN** `capacities object get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc` receives HTTP 404 with `cap_not_found`
- **THEN** stdout is empty and stderr reports `not_found` with exit code 4

### Requirement: Create an object
`capacities object create` SHALL send `POST /object` to create a new object and SHALL return a JSON object containing `"changed": true` alongside the API's created object fields.
It SHALL be a `write`, non-idempotent command that accepts `--data <inline|@file|->`, supports `--dry-run` offline without credentials, and validates the request body locally before sending any request.

#### Scenario: Create object with --data
- **WHEN** `capacities object create --data '{"structureId":"RootPage","properties":{"title":{"type":"title","title":{"value":"New Page"}}}}'` runs with a valid token
- **THEN** the CLI sends `POST /object` with that exact JSON body
- **AND** stdout contains `"changed": true` along with the created object's `id`, `structureId`, `collections`, and `properties`

#### Scenario: Create object with convenience flags
- **WHEN** `capacities object create --structure-id RootPage --title "Meeting Notes" --collection f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01` runs with a valid token
- **THEN** the CLI sends `POST /object` with `structureId: "RootPage"`, `collections: ["f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01"]`, and `properties: { title: { type: "title", title: { value: "Meeting Notes" } } }`
- **AND** stdout contains `"changed": true` and the created object

#### Scenario: Create object from file or stdin via --data
- **WHEN** `capacities object create --data @body.json` or `capacities object create --data -` runs with a valid JSON payload
- **THEN** the CLI reads the payload from the file or standard input and sends `POST /object`

#### Scenario: Convenience flag conflicts with --data
- **WHEN** `capacities object create --structure-id RootPage --data '{"structureId":"RootTask"}'` runs
- **THEN** no API request is sent
- **AND** the command fails with `usage_error` (exit code 2) naming the conflicting field

#### Scenario: Title flag conflicts with --data properties.title
- **WHEN** `capacities object create --title "A" --data '{"structureId":"RootPage","properties":{"title":{"type":"title","title":{"value":"B"}}}}'` runs
- **THEN** no API request is sent
- **AND** the command fails with `usage_error` (exit code 2) naming the conflicting field

#### Scenario: Create object dry run works offline without a token
- **WHEN** `capacities object create --structure-id RootPage --title "Preview" --dry-run` runs with no `CAPACITIES_API_TOKEN`
- **THEN** no API request is sent
- **AND** stdout contains `"dryRun": true` and the `POST` request method, URL, body, and redacted authorization header

#### Scenario: Invalid structure ID or missing required field rejected locally
- **WHEN** `capacities object create --structure-id ../bad` or `capacities object create --data '{}'` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Creation quota reached
- **WHEN** `capacities object create` receives HTTP 402 with `cap_object_creation_quota_reached`
- **THEN** stdout is empty and stderr reports `quota_reached` with exit code 6

### Requirement: Update an object
`capacities object update <id>` SHALL send `PATCH /object` and return `"changed": true` with the API's updated object fields.
It SHALL be a `write`, idempotent command that hardens `<id>` as a UUID, accepts `--data <inline|@file|->` and convenience flags, requires at least one update field locally, and supports `--dry-run` offline without credentials.

#### Scenario: Update object with --data
- **WHEN** `capacities object update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --data '{"properties":{"title":{"type":"title","title":{"value":"Renamed"}}}}'` runs with a valid token
- **THEN** the CLI sends `PATCH /object` with `id` and `properties`
- **AND** stdout contains `"changed": true` and the updated object fields

#### Scenario: Update object with convenience flags
- **WHEN** `capacities object update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --title "Renamed"` runs with a valid token
- **THEN** the CLI sends `PATCH /object` with `id` and `properties.title`
- **AND** stdout contains `"changed": true` and the updated object

#### Scenario: Empty update payload rejected locally
- **WHEN** `capacities object update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc` runs with neither `--data` nor any update flags
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` (exit code 2) stating that at least one of `properties`, `collections`, or `blocks` is required

#### Scenario: Conflicting ID between argument and --data
- **WHEN** `capacities object update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --data '{"id":"00000000-0000-4000-8000-000000000001","collections":[]}'` runs
- **THEN** no API request is sent
- **AND** the command fails with `usage_error` (exit code 2) naming `id`

#### Scenario: Update object dry run works offline without a token
- **WHEN** `capacities object update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --title "Preview" --dry-run` runs with no token
- **THEN** no API request is sent
- **AND** stdout contains `"dryRun": true` and the `PATCH` request details with redacted authorization header

### Requirement: Block destructive bypass via PATCH deleteRequested
`capacities object update <id>` SHALL reject `deleteRequested: true` locally with `invalid_input` (exit code 2) and a `nextSteps` entry pointing to `capacities object delete <id>`.
`deleteRequested: false` SHALL be allowed to restore a trashed object.

#### Scenario: deleteRequested true rejected locally
- **WHEN** `capacities object update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --data '{"deleteRequested":true}'` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` (exit code 2)
- **AND** `error.nextSteps` points to `capacities object delete 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc`

#### Scenario: deleteRequested false restores a trashed object
- **WHEN** `capacities object update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --data '{"deleteRequested":false}'` runs with a valid token
- **THEN** the CLI sends `PATCH /object` with `{"id":"7d2e7f8a-4c3b-4e1d-9f0a-123456789abc","deleteRequested":false}`
- **AND** stdout contains `"changed": true` and the restored object

### Requirement: Delete an object
`capacities object delete <id>` SHALL send `DELETE /object?id=<id>` to move an object to trash by default, or pass `hardDelete=true` with `--hard` to permanently delete it.
It SHALL be a `destructive`, idempotent command requiring UUID hardening, `--yes` (or TTY confirmation, exit code 9) for both modes, empty `200 OK` handling, and offline `--dry-run`.

#### Scenario: Non-interactive delete without --yes fails with exit code 9
- **WHEN** `capacities object delete 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc` or `capacities object delete 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --hard` runs without a terminal and without `--yes`
- **THEN** no API request is sent
- **AND** stdout is empty and stderr reports `confirmation_required` with exit code 9
- **AND** `error.details.argv` and `error.nextSteps` include the exact command with `--yes`

#### Scenario: Soft delete moves object to trash and handles empty 200 OK
- **WHEN** `capacities object delete 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --yes` runs and the API responds with HTTP 200 and an empty body
- **THEN** the CLI sends `DELETE /object?id=7d2e7f8a-4c3b-4e1d-9f0a-123456789abc` without `hardDelete=true`
- **AND** stderr is empty (no `api_error` and no `response_schema_mismatch` warning)
- **AND** stdout contains `{"changed":true,"id":"7d2e7f8a-4c3b-4e1d-9f0a-123456789abc","hardDelete":false}`

#### Scenario: Hard delete passes hardDelete=true
- **WHEN** `capacities object delete 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --hard --yes` runs and the API responds with HTTP 200 and an empty body
- **THEN** the CLI sends `DELETE /object?id=7d2e7f8a-4c3b-4e1d-9f0a-123456789abc&hardDelete=true`
- **AND** stdout contains `{"changed":true,"id":"7d2e7f8a-4c3b-4e1d-9f0a-123456789abc","hardDelete":true}`

#### Scenario: Delete pretty output
- **WHEN** `capacities object delete 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --yes --pretty` or `--hard --yes --pretty` runs
- **THEN** stdout states clearly whether the object was moved to trash or permanently deleted along with its ID

#### Scenario: Delete dry run succeeds without --yes or token
- **WHEN** `capacities object delete 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --hard --dry-run` runs with no token and no `--yes`
- **THEN** no API request is sent
- **AND** stdout contains `"dryRun": true` and the `DELETE` request URL including `hardDelete=true`

### Requirement: Capture an object from a URL
`capacities object create-url [url]` SHALL send `POST /object/url` and return `"changed": true` with the created object fields.
It SHALL be a `write`, non-idempotent command accepting `--data` and convenience options, validating URL syntax and `markdown`/`blocks` mutual exclusion locally, noting the 10 req/60s rate limit, and supporting offline `--dry-run`.

#### Scenario: Create URL object with positional URL and convenience flags
- **WHEN** `capacities object create-url https://example.com/article --title "Example" --description "Summary" --markdown "Notes"` runs with a valid token
- **THEN** the CLI sends `POST /object/url` with `url`, `properties.title`, `properties.description`, and `markdown`
- **AND** stdout contains `"changed": true` and the created object

#### Scenario: Create URL object with --data only
- **WHEN** `capacities object create-url --data '{"url":"https://example.com/article","markdown":"Notes"}'` runs with a valid token
- **THEN** the CLI sends `POST /object/url` with that JSON body
- **AND** stdout contains `"changed": true` and the created object

#### Scenario: Mutual exclusion of markdown and blocks validated locally
- **WHEN** `capacities object create-url --data '{"url":"https://example.com/article","markdown":"Notes","blocks":{"media_notes":[]}}'` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` (exit code 2)

#### Scenario: Conflicting positional URL and --data url rejected
- **WHEN** `capacities object create-url https://example.com/a --data '{"url":"https://example.com/b"}'` runs
- **THEN** no API request is sent
- **AND** the command fails with `usage_error` (exit code 2) naming `url`

#### Scenario: Invalid URL rejected locally
- **WHEN** `capacities object create-url not-a-url` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` (exit code 2)

#### Scenario: Create URL dry run works offline without a token
- **WHEN** `capacities object create-url https://example.com/article --dry-run` runs with no token
- **THEN** no API request is sent
- **AND** stdout contains `"dryRun": true` and the `POST /object/url` request preview

#### Scenario: Rate limit reported without retry
- **WHEN** `capacities object create-url https://example.com/article` receives HTTP 429 with `RateLimit: limit=10, remaining=0, reset=55`
- **THEN** the CLI sends the request exactly once
- **AND** stderr reports `rate_limited` with exit code 5, `retryable: true`, and `details.retryAfterSeconds: 55`

### Requirement: Mutation response schema mismatch preserves changed
When `object create`, `object update`, or `object create-url` receives valid JSON that does not match the bundled SDK object schema, the CLI SHALL emit a `response_schema_mismatch` warning to stderr and still report `"changed": true` on stdout without letting the API payload overwrite `changed`.
Non-object JSON payloads (such as `null`, arrays, or primitives) SHALL be wrapped as `{"changed":true,"data":<raw>}`.

#### Scenario: Mismatched object payload preserves raw fields and CLI changed flag
- **WHEN** `capacities object create` receives HTTP 200 with `{"id":"not-a-uuid","changed":false,"futureField":1}`
- **THEN** stderr contains a `response_schema_mismatch` warning
- **AND** stdout contains `{"id":"not-a-uuid","changed":true,"futureField":1}`

#### Scenario: Mismatched non-object payload wrapped with changed true
- **WHEN** `capacities object update` receives HTTP 200 with `null` or `["unexpected"]`
- **THEN** stderr contains a `response_schema_mismatch` warning
- **AND** stdout contains `{"changed":true,"data":null}` or `{"changed":true,"data":["unexpected"]}`
