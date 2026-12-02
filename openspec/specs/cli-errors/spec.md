# cli-errors Specification

## Purpose
Defines how the CLI reports failures, so an agent can tell what went wrong, whether retrying helps and which command to run next, from the exit code and one structured error.

## Requirements

### Requirement: Semantic exit codes
The CLI SHALL exit with a code from a fixed table, documented in `capacities schema`, that stays stable within a major version.
The table SHALL be: 0 success, 1 general error, 2 usage or invalid input, 3 authentication or permission, 4 not found, 5 rate limited, 6 object creation quota reached, 7 network error or timeout, 8 Capacities server error, 9 confirmation required.

#### Scenario: Success
- **WHEN** a command succeeds
- **THEN** the exit code is 0

#### Scenario: Unknown option
- **WHEN** a command runs with an option it does not define
- **THEN** the exit code is 2

#### Scenario: Missing token
- **WHEN** a command that calls the API runs with no token available
- **THEN** the exit code is 3

### Requirement: Structured error envelope
In `json` and `ndjson` modes a failing command SHALL write the error as the last line of standard error, as one JSON object of the form `{"error":{...}}`.
The inner object SHALL contain `code` (a stable snake_case string), `message`, `exitCode` and `retryable`, and MAY contain `hint`, `details` and `nextSteps`.
In `text` mode the error SHALL be human-readable and SHALL include the code, the message and the hint when there is one.

#### Scenario: Error in JSON mode
- **WHEN** `capacities space get --json` fails because the token is invalid
- **THEN** the last line of standard error parses as an object with an `error` key
- **AND** `error.code` is `not_authenticated`, `error.exitCode` is 3 and `error.retryable` is false

#### Scenario: Error in text mode
- **WHEN** the same failure happens in `text` mode
- **THEN** standard error shows the code, the message and a hint, and contains no JSON

### Requirement: Mapping of Capacities API errors
The CLI SHALL map each Capacities API error code to a fixed CLI error code and exit code, listed in the mapping scenario below.
It SHALL keep the original API code and HTTP status in `details.apiCode` and `details.status`.

#### Scenario: Mapping table
- **WHEN** the API responds with an error code
- **THEN** the CLI maps it as follows:
  - `cap_not_authenticated` to `not_authenticated`, exit code 3
  - `cap_scope_insufficient` to `scope_insufficient`, exit code 3
  - `cap_not_found` to `not_found`, exit code 4
  - `cap_invalid_input` to `invalid_input`, exit code 2
  - `cap_rate_limit_exceeded` to `rate_limited`, exit code 5
  - `cap_object_creation_quota_reached` to `quota_reached`, exit code 6
  - `cap_server_error`, `cap_service_unavailable` and any unrecognized code on a 5xx response to `server_error`, exit code 8
  - any unrecognized code on another status to `api_error`, exit code 1

#### Scenario: Not found
- **WHEN** the API responds with HTTP 404 and code `cap_not_found`
- **THEN** the CLI error code is `not_found`, the exit code is 4, `details.apiCode` is `cap_not_found` and `details.status` is 404

#### Scenario: Missing scope
- **WHEN** the API responds with `cap_scope_insufficient` and lists missing scopes
- **THEN** the CLI error code is `scope_insufficient` and `details.missingScopes` lists the scopes the token lacks

### Requirement: Actionable hints and next steps
Errors that the caller can fix SHALL include a `hint` that states the fix.
When a specific command helps, the error SHALL include `nextSteps`, an array of objects with `command` and `description`.

#### Scenario: Missing token hint
- **WHEN** a command fails because no token is available
- **THEN** the hint names `CAPACITIES_API_TOKEN` and `capacities auth login`
- **AND** `nextSteps` contains `capacities auth login`

#### Scenario: Unknown command suggestion
- **WHEN** `capacities spaec get` runs
- **THEN** the command fails with a usage error whose `nextSteps` suggests `capacities space`

### Requirement: Rate-limit reporting without silent retries
When the API rejects a request with HTTP 429, the CLI SHALL fail with `rate_limited`, mark it `retryable`, and report in `details.retryAfterSeconds` how long to wait, taken from the `RateLimit` response header when present.
The CLI SHALL NOT retry a rate-limited request automatically.

#### Scenario: Rate limited
- **WHEN** the API responds with HTTP 429 and the header `RateLimit: limit=10, remaining=0, reset=42`
- **THEN** the CLI error code is `rate_limited`, the exit code is 5, `retryable` is true and `details.retryAfterSeconds` is 42
- **AND** the CLI sent the request exactly once

### Requirement: Network failures and timeouts
The CLI SHALL abort a request that takes longer than the timeout, which defaults to 30 seconds and can be set with the global option `--timeout <seconds>`.
A timeout SHALL fail with `timeout` and a connection failure with `network_error`, both with exit code 7 and `retryable` true.

#### Scenario: Request timeout
- **WHEN** the API does not respond within the configured timeout
- **THEN** the CLI error code is `timeout` and the exit code is 7

#### Scenario: Connection failure
- **WHEN** the API host cannot be reached
- **THEN** the CLI error code is `network_error` and the exit code is 7

### Requirement: Secrets never appear in output
The CLI SHALL NOT write the API token, or any part of it beyond the `cap-api-` prefix, to standard output or standard error, including in error details and debug output.

#### Scenario: Token absent from errors
- **WHEN** a request fails while using the token `cap-api-secret123`
- **THEN** neither standard output nor standard error contains `secret123`
