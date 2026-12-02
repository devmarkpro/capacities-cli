# Spec Delta

## MODIFIED Requirements

### Requirement: Standard output carries only result data
The CLI SHALL write only the successful result of a command to standard output.
Errors, warnings, hints, progress and other diagnostics SHALL go to standard error.
When a non-streaming command fails, standard output SHALL stay empty.
When a streaming `--all` command fails after emitting earlier pages, already-emitted complete NDJSON items MAY remain on standard output while the error is written to standard error.

#### Scenario: Successful command
- **WHEN** a command succeeds
- **THEN** its result is written to standard output
- **AND** nothing except optional warnings is written to standard error

#### Scenario: Failed command
- **WHEN** a non-streaming command fails
- **THEN** standard output is empty
- **AND** the error is written to standard error

#### Scenario: Streaming command fails mid-stream
- **WHEN** a paginated command running with `--all` fails after emitting items from an earlier page
- **THEN** the previously emitted NDJSON items remain intact on standard output
- **AND** the structured error is written to standard error with the failure's semantic exit code

### Requirement: Stable JSON result contract
In `json` mode a command SHALL write exactly one JSON document followed by a newline.
Field names SHALL be camelCase and match the Capacities API where the data comes from the API.
Within a major version, fields SHALL only be added, never renamed, retyped or removed.
Under `--all`, a page failing SDK schema validation SHALL emit a `response_schema_mismatch` warning to standard error and fail closed with `api_error` (exit code 1).

#### Scenario: Single JSON document
- **WHEN** `capacities space get --json` succeeds
- **THEN** standard output parses as exactly one JSON value

#### Scenario: Output matches the declared schema
- **WHEN** any command succeeds in `json` mode without a `response_schema_mismatch` warning
- **THEN** its output validates against the output schema that `capacities schema <command>` reports for it

#### Scenario: API response schema mismatch passes raw data through with a warning
- **WHEN** a non-streaming command receives valid JSON from the Capacities API that does not match the bundled SDK response schema
- **THEN** the CLI emits a `response_schema_mismatch` warning to standard error
- **AND** writes the raw JSON response to standard output so a newer API field does not break the caller

#### Scenario: API response schema mismatch during --all fails closed
- **WHEN** a paginated command running with `--all` receives a page that does not match the bundled SDK response schema
- **THEN** the CLI emits a `response_schema_mismatch` warning followed by an `api_error` error on standard error and exits with code 1
- **AND** any NDJSON items emitted from earlier valid pages remain intact on standard output while no further page requests are sent

### Requirement: Field selection
The CLI SHALL support `--fields <paths>` (comma-separated dot paths) to limit a JSON result to selected fields.
Path segments crossing an array SHALL apply to each element; for paginated lists they SHALL project each item while keeping `{ items, nextCursor }` (or each streamed item under `--all`).
A path absent from the output schema SHALL fail with a usage error listing available fields.

#### Scenario: Select fields
- **WHEN** `capacities space get --json --fields id,title` succeeds
- **THEN** the result contains only the `id` and `title` fields

#### Scenario: Select fields on a paginated list
- **WHEN** a paginated list command runs with `--json --fields id,title`
- **THEN** the result is `{ items, nextCursor }` where each element of `items` contains only `id` and `title`

#### Scenario: Select fields on a streamed paginated list
- **WHEN** a paginated list command runs with `--all --fields id,title`
- **THEN** each NDJSON line contains only `id` and `title`

#### Scenario: Unknown field
- **WHEN** `capacities space get --fields nope` runs
- **THEN** the command fails with a usage error that lists the available fields of the result

#### Scenario: Unknown field on a paginated list
- **WHEN** a paginated list command runs with `--fields nope`
- **THEN** no API request is sent
- **AND** the command fails with a usage error that lists the available item fields

## ADDED Requirements

### Requirement: Mid-stream HTTP 429 recovery during pagination
If `--all` encounters HTTP 429 on a subsequent page, the CLI SHALL keep already-emitted NDJSON items on standard output, SHALL NOT retry the request, and SHALL exit with code 5 (`rate_limited`, `retryable: true`) reporting `details.nextCursor` and `details.retryAfterSeconds` when available.

#### Scenario: Mid-stream HTTP 429 recovery with --all
- **WHEN** a paginated list command runs with `--all`, emits page 1 with `nextCursor` `<cursor>`, and receives HTTP 429 on the next page
- **THEN** page 1 items stay written as NDJSON on standard output
- **AND** the CLI does not retry the rate-limited page request
- **AND** standard error reports `rate_limited` with exit code 5, `retryable: true`, `details.nextCursor` set to `<cursor>`, and `details.retryAfterSeconds` when available
- **AND** passing `--cursor <cursor>` resumes from the failed page
