# Agent usage and CLI contract

`capacities-cli` is designed first for AI agents and scripts, with human-readable output via `--pretty`.
The full behavioral contract lives in [openspec/specs/](../openspec/specs/).

## Output modes and streams

- Compact JSON is written to stdout by default, even in an interactive terminal (`--json` is accepted as an alias). Never rely on an environment variable to switch output modes.
- As an explicit exception, `capacities completion <shell>` writes the raw shell script to stdout by default and returns `{"shell","script"}` when `--json`, `--output json`, or `--output ndjson` is passed. Errors on stderr still default to JSON.
- Pass `--pretty` (or `--output text`) for readable tables and fields, and `--output ndjson` for line-delimited JSON.
- Stdout carries only result data. Warnings, prompts, and errors go to stderr.
- On failure for non-streaming commands, stdout stays empty and the last line of stderr in JSON or NDJSON mode is one JSON object: `{"error":{"code":"...","message":"...","exitCode":...,"retryable":...,"hint":"...","details":{...},"nextSteps":[...]}}`.
- When streaming with `--all` fails mid-stream, earlier NDJSON items stay on stdout and stderr carries the error. For HTTP 429, exit code `5` includes `details.nextCursor` and `details.retryAfterSeconds` so you can resume with `--cursor`.
- Non-terminal streams never receive ANSI escape sequences. Setting `NO_COLOR=1` or `TERM=dumb` also disables color in terminals.

If you want readable output in your own interactive shell without breaking agent subprocesses, use a shell alias:

```bash
alias cap='capacities --pretty'
```

## Authentication precedence

The CLI checks for a Capacities API token (`cap-api-...`) in this order:

1. `CAPACITIES_API_TOKEN` environment variable.
2. OS keychain (macOS Keychain, Windows Credential Manager, or Secret Service on Linux), managed with `capacities auth login` and `capacities auth logout`.

Tokens are never accepted as CLI options and never written to plain-text files.
To pipe a token into `auth login` non-interactively:

```bash
printf '%s\n' "$TOKEN" | capacities auth login --json
```

To remove the stored token from the OS keychain:

```bash
capacities auth logout --json
```

## Self-discovery and diagnostics

`capacities schema` works offline with no token and prints a deterministic JSON manifest covering every command, its effect (`read`, `write`, `destructive`), idempotency, examples, input and output JSON Schemas, global options, exit codes, and error codes.

```bash
capacities schema
capacities schema space get
capacities doctor
```

`capacities doctor` runs offline with zero network calls by default and exits `0` once the report completes (`ok: false` with `nextSteps` indicates failed checks).
Pass `--check-api` to verify live `GET /space` connectivity.

## Semantic exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success |
| `1` | General or unexpected error |
| `2` | Usage error or invalid input |
| `3` | Authentication or missing scope |
| `4` | Resource not found |
| `5` | Rate limited (`retryable: true`, see `details.retryAfterSeconds`) |
| `6` | Object creation quota reached |
| `7` | Network error or timeout (`retryable: true`) |
| `8` | Capacities server error (`retryable: true`) |
| `9` | Confirmation required (re-run with `--yes`) |

## Shell completions

Generate dynamic tab-completion scripts offline from the registered commands and options:

```bash
# Bash
eval "$(capacities completion bash)"

# Zsh
eval "$(capacities completion zsh)"

# Fish
capacities completion fish > ~/.config/fish/completions/capacities.fish

# PowerShell
capacities completion powershell | Out-String | Invoke-Expression
```

Option value completions apply to space-separated flags (for example `--output <TAB>`).
