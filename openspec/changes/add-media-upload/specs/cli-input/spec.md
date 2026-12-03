# Spec Delta

## MODIFIED Requirements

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
