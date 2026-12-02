# cli-output Specification

## Purpose
Defines how command results reach the caller, so agents and scripts can parse output reliably and humans still get readable output in a terminal.

## Requirements

### Requirement: Standard output carries only result data
The CLI SHALL write only the successful result of a command to standard output.
Errors, warnings, hints, progress and other diagnostics SHALL go to standard error.
When a command fails, standard output SHALL stay empty.

#### Scenario: Successful command
- **WHEN** a command succeeds
- **THEN** its result is written to standard output
- **AND** nothing except optional warnings is written to standard error

#### Scenario: Failed command
- **WHEN** a command fails
- **THEN** standard output is empty
- **AND** the error is written to standard error

### Requirement: Output mode selection
The CLI SHALL support the global option `--output <mode>` with the modes `json`, `ndjson` and `text`, `--pretty` as an alias for `--output text`, and `--json` as an alias for `--output json`.
The default mode SHALL be `json`, whether or not standard output is a terminal.
The output mode SHALL NOT be read from an environment variable.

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

### Requirement: Stable JSON result contract
In `json` mode a command SHALL write exactly one JSON document followed by a newline.
Field names SHALL be camelCase and match the Capacities API where the data comes from the API.
Within a major version, fields SHALL only be added, never renamed, retyped or removed.

#### Scenario: Single JSON document
- **WHEN** `capacities space get --json` succeeds
- **THEN** standard output parses as exactly one JSON value

#### Scenario: Output matches the declared schema
- **WHEN** any command succeeds in `json` mode without a `response_schema_mismatch` warning
- **THEN** its output validates against the output schema that `capacities schema <command>` reports for it

#### Scenario: API response schema mismatch passes raw data through with a warning
- **WHEN** the Capacities API returns valid JSON that does not match the bundled SDK response schema
- **THEN** the CLI emits a `response_schema_mismatch` warning to standard error
- **AND** writes the raw JSON response to standard output so a newer API field does not break the caller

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
A path segment that reaches an array SHALL apply the rest of the path to each element, and for a paginated list result the paths SHALL apply to each item.
A path that does not exist in the output schema SHALL fail with a usage error that lists the available fields.

#### Scenario: Select fields
- **WHEN** `capacities space get --json --fields id,title` succeeds
- **THEN** the result contains only the `id` and `title` fields

#### Scenario: Unknown field
- **WHEN** `capacities space get --fields nope` runs
- **THEN** the command fails with a usage error that lists the available fields of the result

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
