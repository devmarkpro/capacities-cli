# cli-output Specification

## Purpose
Defines how command results reach the caller, so agents and scripts can parse output reliably and humans still get readable output in a terminal.

## Requirements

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

### Requirement: Output mode selection
The CLI SHALL support the global option `--output <mode>` with the modes `json`, `ndjson` and `text`, `--pretty` as an alias for `--output text`, and `--json` as an alias for `--output json`.
The default mode SHALL be `json`, whether or not standard output is a terminal.
The output mode SHALL NOT be read from an environment variable.
Exception: `capacities completion` SHALL output raw text by default unless `--json` or `--output json|ndjson` is set, while stderr stays JSON by default.

#### Scenario: JSON by default in a pipe
- **WHEN** a command runs with standard output redirected to a pipe or file and no output option
- **THEN** the result is written as a single JSON document

#### Scenario: JSON by default in a terminal
- **WHEN** a command runs with standard output attached to a terminal and no output option
- **THEN** the result is written as a single JSON document

#### Scenario: Pretty output for humans
- **WHEN** a command runs with `--pretty`
- **THEN** the result is written as human-readable text, using a table for collections

#### Scenario: Conflicting output options
- **WHEN** a command runs with `--pretty --output json`
- **THEN** the command fails with a usage error that names both options

#### Scenario: Unknown mode
- **WHEN** a command runs with `--output yaml`
- **THEN** the command fails with a usage error that lists the supported modes

#### Scenario: Completion defaults to raw script on stdout with JSON errors on stderr
- **WHEN** `capacities completion bash` succeeds without an output option, and when `capacities completion tcsh` fails without an output option
- **THEN** the succeeding run writes the raw bash completion script to standard output
- **AND** the failing run leaves standard output empty and writes the JSON error envelope to standard error

#### Scenario: Completion honors explicit --json mode
- **WHEN** `capacities completion bash --json`, `capacities completion bash --output json`, or `capacities completion bash --output ndjson` runs
- **THEN** standard output parses as a single JSON object with `shell` and `script` fields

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

### Requirement: Mutation results report whether anything changed
A command that can modify data SHALL include a boolean `changed` field in its JSON result.
`changed` SHALL be `false` when the command completed without modifying anything, such as deleting a token that was not stored.

#### Scenario: Idempotent no-op
- **WHEN** `capacities auth logout --json` runs and no token is stored in the keychain
- **THEN** the command succeeds and its result contains `"changed": false`

### Requirement: Paginated list results
A command that returns a paginated collection SHALL return a JSON object with an `items` array and a `nextCursor` field, which is `null` on the last page.
Such a command SHALL accept `--cursor <cursor>` to continue from a previous page and `--all` to fetch every page.
With `--all`, the CLI SHALL write one item per line as NDJSON while it fetches.

#### Scenario: First page
- **WHEN** a list command runs without `--cursor` or `--all`
- **THEN** the result contains up to one page of `items` and a `nextCursor`

#### Scenario: All pages
- **WHEN** a list command runs with `--all`
- **THEN** every item from every page is written to standard output as one JSON object per line

### Requirement: Field selection
The CLI SHALL support the global option `--fields <paths>`, a comma-separated list of dot paths, to limit a JSON result to the selected fields.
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

### Requirement: Warnings
The CLI SHALL write warnings to standard error and SHALL NOT let a warning change the exit code.
In `json` and `ndjson` modes each warning SHALL be one line in the form `{"warning":{"code":"...","message":"..."}}`.
In `text` mode a warning SHALL be a line starting with `Warning:`.

#### Scenario: Warning in JSON mode
- **WHEN** a command emits a warning while running in `json` mode
- **THEN** standard error contains a line that parses as an object with a `warning` key holding `code` and `message`
- **AND** the exit code is the same as without the warning

### Requirement: Terminal behavior and color
The CLI SHALL NOT write ANSI escape sequences to a stream that is not a terminal.
It SHALL disable color when `NO_COLOR` is set to a non-empty value or `TERM` is `dumb`.
It SHALL NOT show spinners, progress animations, pagers or interactive prompts unless the relevant streams are terminals.

#### Scenario: Piped output has no escape codes
- **WHEN** a command runs with standard output and standard error redirected to files
- **THEN** neither file contains ANSI escape sequences

#### Scenario: Pretty output piped to a file
- **WHEN** a command runs with `--pretty` and standard output redirected to a file
- **THEN** the file contains the text output without ANSI escape sequences

#### Scenario: NO_COLOR in a terminal
- **WHEN** a command runs in a terminal with `--pretty` and `NO_COLOR=1`
- **THEN** the text output contains no ANSI escape sequences

### Requirement: Mid-stream HTTP 429 recovery during pagination
If `--all` encounters HTTP 429 on a subsequent page, the CLI SHALL keep already-emitted NDJSON items on standard output, SHALL NOT retry the request, and SHALL exit with code 5 (`rate_limited`, `retryable: true`) reporting `details.nextCursor` and `details.retryAfterSeconds` when available.

#### Scenario: Mid-stream HTTP 429 recovery with --all
- **WHEN** a paginated list command runs with `--all`, emits page 1 with `nextCursor` `<cursor>`, and receives HTTP 429 on the next page
- **THEN** page 1 items stay written as NDJSON on standard output
- **AND** the CLI does not retry the rate-limited page request
- **AND** standard error reports `rate_limited` with exit code 5, `retryable: true`, `details.nextCursor` set to `<cursor>`, and `details.retryAfterSeconds` when available
- **AND** passing `--cursor <cursor>` resumes from the failed page
