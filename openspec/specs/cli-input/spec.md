# cli-input Specification

## Purpose
Defines how commands accept input and how the CLI protects the caller's data, so agents can send exact API payloads safely and never get stuck on an interactive prompt.

## Requirements

### Requirement: Raw JSON request bodies
Every command that sends a JSON request body SHALL accept the body through `--data <value>`, where the value is inline JSON, `@<path>` for a file, or `-` for standard input.
The body SHALL use the same shape as the Capacities API request body, except that file-backed upload commands such as `capacities media upload <file>` always measure `fileSize` from `<file>` and reject `fileSize` (as well as CLI-only resume flags) in `--data`.

#### Scenario: Inline body
- **WHEN** a body command runs with `--data '{"title":"Hello"}'`
- **THEN** the request body sent to the API is `{"title":"Hello"}`

#### Scenario: Body from a file
- **WHEN** a body command runs with `--data @body.json`
- **THEN** the request body is read from `body.json`

#### Scenario: Body from standard input
- **WHEN** a body command runs with `--data -` and JSON on standard input
- **THEN** the request body is read from standard input

#### Scenario: Malformed JSON
- **WHEN** a body command runs with `--data '{not json'`
- **THEN** the command fails with `invalid_input` and exit code 2 before any request is sent

#### Scenario: File-backed upload rejects derived fileSize in --data
- **WHEN** `capacities media upload ./diagram.png --data '{"fileSize":123}'` runs
- **THEN** the command fails with `usage_error` (exit code 2) naming `fileSize` before any request is sent

### Requirement: Convenience flags and raw bodies do not silently conflict
A command MAY offer convenience flags for common body fields.
When a convenience flag and `--data` set the same field, the command SHALL fail with a usage error that names the field, rather than choosing one value.

#### Scenario: Conflicting field
- **WHEN** a body command runs with `--title A --data '{"title":"B"}'`
- **THEN** the command fails with exit code 2 and the message names the `title` field

### Requirement: Local validation before any request
The CLI SHALL validate arguments, options and request bodies against the command's input schema before sending a request.
A validation failure SHALL fail with `invalid_input`, exit code 2, and `details.issues`, a list of objects with `path` and `message`.
For an enumerated value, the message SHALL list the allowed values.

#### Scenario: Invalid body field
- **WHEN** a body command runs with a body that fails the input schema
- **THEN** no request is sent
- **AND** `details.issues` names the path of each invalid field

### Requirement: Identifier hardening
The CLI SHALL reject an identifier argument or option that contains control characters, whitespace, `?`, `#`, `%`, `/`, `\` or the sequence `..`, and SHALL reject a value that does not match the identifier format the API expects, such as a UUID.
Rejection SHALL fail with `invalid_input` and exit code 2 before any request is sent.

#### Scenario: Path traversal attempt
- **WHEN** a command receives the identifier `../space`
- **THEN** the command fails with `invalid_input` and no request is sent

#### Scenario: Hidden control character
- **WHEN** a command receives an identifier containing a zero-width or other control character
- **THEN** the command fails with `invalid_input` and no request is sent

### Requirement: Dry run for mutations
Every command that sends a mutating request to the Capacities API SHALL support `--dry-run`.
With `--dry-run`, the CLI SHALL perform all local validation, send no request, and write a result with `dryRun: true` and the `request` it would send: method, URL, query parameters and body, with the authorization header redacted.
For raw binary `application/octet-stream` requests, `request.body` SHALL be a JSON metadata summary (`contentType` and `byteLength`) rather than raw binary bytes.

#### Scenario: Dry run sends nothing
- **WHEN** a mutating command runs with `--dry-run` and valid input
- **THEN** no request reaches the API
- **AND** the result contains `"dryRun": true` and the method, URL and body of the request

#### Scenario: Dry run still validates
- **WHEN** a mutating command runs with `--dry-run` and invalid input
- **THEN** the command fails with `invalid_input` exactly as it would without `--dry-run`

#### Scenario: Dry run for binary octet-stream request summarizes payload safely
- **WHEN** a mutating command previewing an `application/octet-stream` upload runs with `--dry-run`
- **THEN** no request reaches the API
- **AND** `request.body` contains `contentType: "application/octet-stream"` and the integer `byteLength` rather than raw binary bytes

### Requirement: Confirmation for destructive actions
A destructive command SHALL ask for confirmation when standard input and standard error are terminals, and SHALL proceed without asking when `--yes` is given.
Without a terminal and without `--yes`, it SHALL fail with `confirmation_required` and exit code 9, and its `nextSteps` SHALL show the same command with `--yes`.

#### Scenario: Agent without --yes
- **WHEN** a destructive command runs with standard input not attached to a terminal and without `--yes`
- **THEN** nothing is modified, the exit code is 9 and `nextSteps` contains the command with `--yes`

#### Scenario: Agent with --yes
- **WHEN** the same command runs with `--yes`
- **THEN** it proceeds without prompting

### Requirement: No interactive prompts without a terminal
The CLI SHALL NOT wait for interactive input when standard input is not a terminal, except when the caller explicitly asked to read from standard input, such as with `--data -`.

#### Scenario: Non-interactive run never blocks
- **WHEN** any command runs with standard input closed or redirected and without arguments that read from it
- **THEN** the command finishes without waiting for input
