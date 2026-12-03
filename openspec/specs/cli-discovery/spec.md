# cli-discovery Specification

## Purpose
Defines how the CLI describes itself, so an agent can learn every command, its input and output, and its side effects without reading the source or guessing.

## Requirements

### Requirement: Help text standard
Every command's `--help` SHALL include a one-line summary, a description of what the command does and when to use it, at least one runnable example, and every option with its type, default and environment variable where one applies.
A command with side effects SHALL state them in its help.

#### Scenario: Command help
- **WHEN** `capacities space get --help` runs
- **THEN** the output contains the summary, a when-to-use description, at least one example and the global options

#### Scenario: Every command is documented
- **WHEN** the test suite inspects every registered command
- **THEN** each one has a summary, a description and at least one example

### Requirement: Root help points to discovery and states affiliation
The root `capacities --help` SHALL mention `capacities schema` as the machine-readable way to discover commands.
It SHALL state that the CLI is a community project that is not affiliated with Capacities.

#### Scenario: Root help
- **WHEN** `capacities --help` runs
- **THEN** the output mentions `capacities schema` and contains the non-affiliation notice

### Requirement: Command effect annotations
Every command SHALL declare its effect as `read`, `write` or `destructive`, and whether it is idempotent.
The effect SHALL appear in the command's help and in the schema manifest.

#### Scenario: Read-only command
- **WHEN** the manifest entry for `space get` is inspected
- **THEN** its effect is `read` and it is idempotent

### Requirement: Machine-readable manifest
`capacities schema` SHALL write a JSON manifest containing the CLI name and version, the Capacities API version it targets, the global options, the exit code table, the error codes, and every command with its name, summary, description, effect, idempotency, examples, input JSON Schema and output JSON Schema.
Commands SHALL be sorted by name so the manifest is deterministic.

#### Scenario: Full manifest
- **WHEN** `capacities schema` runs
- **THEN** standard output is one JSON document that lists every registered command, sorted by name, each with an input and output JSON Schema

#### Scenario: Deterministic output
- **WHEN** `capacities schema` runs twice with the same version
- **THEN** both outputs are byte-for-byte identical

### Requirement: Single-command schema
`capacities schema <command...>` SHALL write the manifest entry for one command, addressed by its path, such as `capacities schema space get`.
An unknown command path SHALL fail with a usage error that suggests the closest known commands.

#### Scenario: One command
- **WHEN** `capacities schema space get` runs
- **THEN** standard output is the manifest entry for `space get`

#### Scenario: Unknown command path
- **WHEN** `capacities schema space nope` runs
- **THEN** the command fails with exit code 2 and suggests known `space` commands

### Requirement: Discovery works offline
`capacities schema`, `capacities version`, `capacities completion <shell>`, `capacities doctor` (without `--check-api`), and every `--help` SHALL work without a token, without network access and without a configured keychain.

#### Scenario: No token, no network
- **WHEN** `capacities schema` runs with `CAPACITIES_API_TOKEN` unset and no network
- **THEN** it succeeds with exit code 0

#### Scenario: Completion works offline
- **WHEN** `capacities completion bash` runs with `CAPACITIES_API_TOKEN` unset, no keychain, and no network
- **THEN** it succeeds with exit code 0

#### Scenario: Doctor works offline by default
- **WHEN** `capacities doctor` runs without `--check-api`, with `CAPACITIES_API_TOKEN` unset, no keychain, and an unreachable API URL
- **THEN** it succeeds with exit code 0 and makes no network requests

### Requirement: Version information
`capacities --version` SHALL print the CLI version as plain semver.
`capacities version` SHALL report the CLI version, the targeted Capacities API version, the SDK version, the runtime and the platform, and with `--pretty` SHALL include the non-affiliation notice.

#### Scenario: Plain version
- **WHEN** `capacities --version` runs
- **THEN** standard output is the version string followed by a newline

#### Scenario: Detailed version as JSON
- **WHEN** `capacities version --json` runs
- **THEN** the result contains `version`, `apiVersion`, `sdkVersion`, `runtime` and `platform`

### Requirement: Dynamic shell completion generation
`capacities completion <shell>` SHALL support `bash`, `zsh`, `fish`, and `powershell`. It SHALL dynamically generate deterministic completion scripts using `\n` line endings from all registered commands, groups, command options, global options, and enumerated input values, failing with exit code 2 when the shell argument is missing or unsupported.

#### Scenario: Generate raw completion script for each supported shell
- **WHEN** `capacities completion <shell>` runs for `bash`, `zsh`, `fish`, and `powershell`
- **THEN** each invocation exits with code 0 and empty standard error
- **AND** standard output is a non-empty script containing registered commands, subcommands, and options for that shell

#### Scenario: Deterministic completion output
- **WHEN** `capacities completion bash` runs twice with the same CLI version
- **THEN** both standard output streams are byte-for-byte identical and use `\n` line endings

#### Scenario: Unsupported shell
- **WHEN** `capacities completion tcsh` runs
- **THEN** the command fails with exit code 2 and empty standard output
- **AND** standard error reports `invalid_input` with `details.issues` listing `bash`, `zsh`, `fish`, and `powershell`

#### Scenario: Missing shell argument
- **WHEN** `capacities completion` runs without a shell argument
- **THEN** the command fails with `usage_error`, exit code 2, empty standard output, and a JSON error envelope on standard error

### Requirement: Shell completion output formats and field selection
Without an explicit JSON output option (or with `--pretty` or `--output text`), `capacities completion <shell>` SHALL write the raw script to standard output without ANSI escape sequences, while `--fields` SHALL still validate field paths and warn on stderr. With `--json`, `--output json`, or `--output ndjson`, it SHALL write `{"shell":"<shell>","script":"..."}` matching `capacities schema completion`.

#### Scenario: JSON output and field selection
- **WHEN** `capacities completion bash --json` runs, and when `capacities completion bash --json --fields shell` runs
- **THEN** `--json` writes `{"shell":"bash","script":"..."}` matching the `outputSchema` of `capacities schema completion`
- **AND** `--json --fields shell` writes `{"shell":"bash"}`

#### Scenario: Field selection in default raw script mode
- **WHEN** `capacities completion bash --fields shell` runs, and when `capacities completion bash --fields nope` runs
- **THEN** `--fields shell` writes the raw script to standard output and emits a `fields_ignored_in_text_mode` warning on standard error
- **AND** `--fields nope` fails with `usage_error`, exit code 2, and empty standard output

### Requirement: Diagnostic report structure and remediation
`capacities doctor` SHALL return JSON containing `ok`, `version`, `apiVersion`, `sdkVersion`, `runtime`, `platform`, `apiUrl` (`value`, `source`, `valid`), `keychain` (`status`, optional `hasToken`), `auth` (`source`, optional `tokenPrefix`), `api` (`checked`, optional `reachable`, `space`, `errorCode`, `retryable`, `retryAfterSeconds`), `checks`, and deduplicated `nextSteps` for failed checks, or an ASCII checklist in `--pretty` mode without ANSI escape sequences when piped.

#### Scenario: Offline diagnostics with env token and unavailable keychain
- **WHEN** `capacities doctor` runs with `CAPACITIES_API_TOKEN` set, no OS keychain available, and no `--check-api` flag
- **THEN** exit code is 0, `ok` is `true`, `auth.source` is `"env"`, `auth.tokenPrefix` is `"cap-api-***"`, `keychain.status` is `"unavailable"`, `keychain` check is `"warn"`, `auth` check is `"pass"`, `api.checked` is `false`, `api` check is `"skipped"`, and zero network requests are sent

#### Scenario: Offline diagnostics with no token configured
- **WHEN** `capacities doctor` runs with `CAPACITIES_API_TOKEN` unset and no token stored in the OS keychain
- **THEN** exit code is 0, `ok` is `false`, `auth.source` is `"none"`, the `auth` check has status `"fail"`, and `nextSteps` includes actionable remediation

#### Scenario: Offline diagnostics with insecure CAPACITIES_API_URL
- **WHEN** `capacities doctor` runs with `CAPACITIES_API_URL` set to `http://example.com`
- **THEN** exit code is 0, `ok` is `false`, `apiUrl.source` is `"env"`, `apiUrl.valid` is `false`, the `apiUrl` check has status `"fail"`, and `nextSteps` explains valid HTTPS or localhost URLs

#### Scenario: Offline diagnostics with keychain access denied and no env token
- **WHEN** `capacities doctor` runs with `CAPACITIES_API_TOKEN` unset and OS keychain access denied
- **THEN** exit code is 0, `ok` is `false`, `keychain.status` is `"access_denied"`, the `keychain` check has status `"fail"`, and `nextSteps` suggests unlocking the keychain or setting `CAPACITIES_API_TOKEN`

#### Scenario: Pretty output checklist
- **WHEN** `capacities doctor --pretty` runs with standard output redirected to a pipe
- **THEN** exit code is 0 and standard output contains a readable ASCII checklist showing versions, check statuses, remediation steps when failed, and the non-affiliation notice without ANSI escape sequences

### Requirement: Offline default and exit code contract for diagnostics
By default, `capacities doctor` SHALL perform zero network requests (including no automatic update checks) and report `api.checked` as `false` with `api` check status `skipped`. It SHALL exit with code 0 whenever diagnostic evaluation completes, setting `ok` to `false` on failed checks, while CLI invocation errors (such as unknown flags or invalid `--fields`) SHALL fail with exit code 2.

#### Scenario: No background network calls by default
- **WHEN** `capacities doctor` runs without `--check-api` while `CAPACITIES_API_TOKEN` is set
- **THEN** zero network requests are sent, `api.checked` is `false`, and the `api` check has status `"skipped"`

#### Scenario: CLI usage error still exits with code 2
- **WHEN** `capacities doctor --fields nope` or `capacities doctor --unknown-flag` runs
- **THEN** the command fails with `usage_error`, exit code 2, empty standard output, and a JSON error envelope on standard error

### Requirement: Optional live API reachability check in doctor
When `--check-api` is passed, `capacities doctor` SHALL verify reachability with a single `GET /space` request when `CAPACITIES_API_URL` is valid and an active token is available, and SHALL NOT retry HTTP 429 responses. When `CAPACITIES_API_URL` is invalid or no token is configured, it SHALL skip the network request and report `api.checked` as `false` with `api` check status `skipped`.

#### Scenario: Online diagnostics with --check-api succeeds
- **WHEN** `capacities doctor --check-api` runs against a healthy API with a valid token
- **THEN** exit code is 0, `ok` is `true`, `api.checked` is `true`, `api.reachable` is `true`, `api.space` contains `id` and `title`, and exactly one `GET /space` request is sent

#### Scenario: Online diagnostics with --check-api reports rejected token
- **WHEN** `capacities doctor --check-api` runs and the API responds with HTTP 401 `cap_not_authenticated`
- **THEN** exit code is 0, `ok` is `false`, `api.checked` is `true`, `api.reachable` is `false`, `api.errorCode` is `"not_authenticated"`, the `api` check has status `"fail"`, and `nextSteps` includes re-authentication

#### Scenario: Online diagnostics with --check-api reports rate limit without retrying
- **WHEN** `capacities doctor --check-api` receives HTTP 429 with header `RateLimit: limit=10, remaining=0, reset=42`
- **THEN** exit code is 0, `ok` is `false`, `api.errorCode` is `"rate_limited"`, `api.retryable` is `true`, `api.retryAfterSeconds` is `42`, and the CLI sent the request exactly once

#### Scenario: Online diagnostics with --check-api reports connection failure
- **WHEN** `capacities doctor --check-api` cannot reach `CAPACITIES_API_URL`
- **THEN** exit code is 0, `ok` is `false`, `api.checked` is `true`, `api.reachable` is `false`, `api.errorCode` is `"network_error"`, `api.retryable` is `true`, and `nextSteps` suggests checking connectivity and `CAPACITIES_API_URL`

#### Scenario: Online diagnostics with --check-api skips network when prerequisites fail
- **WHEN** `capacities doctor --check-api` runs with no token available or with an invalid `CAPACITIES_API_URL`
- **THEN** zero network requests are sent, `api.checked` is `false`, the `api` check status is `"skipped"`, and `ok` is `false`

### Requirement: Diagnostic output redacts secrets and URL credentials
`capacities doctor` SHALL NOT write any API token beyond its `cap-api-***` prefix (or `***` for non-standard tokens) to standard output or standard error, including inside API error messages, and SHALL mask any userinfo credentials embedded in `CAPACITIES_API_URL` before reporting `apiUrl.value`.

#### Scenario: Active token and API error secrets are redacted
- **WHEN** `capacities doctor --check-api` runs with token `cap-api-secret123` (or non-standard token `secret-xyz`) and the API echoes that secret in an error message
- **THEN** neither standard output nor standard error contains `secret123` or `secret-xyz`, and `auth.tokenPrefix` reports only `cap-api-***` (or `***`)

#### Scenario: URL credentials are masked in apiUrl.value
- **WHEN** `capacities doctor` runs with `CAPACITIES_API_URL` set to `https://user:pass@api.example.com`
- **THEN** `apiUrl.value` masks the credentials and neither standard output nor standard error contains `user` or `pass` in clear text
