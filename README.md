# capacities-cli

An agent-friendly command line interface for the Capacities public HTTP API.

> Community project: `capacities-cli` is not affiliated with, endorsed by, or maintained by Capacities.

## What it does

`capacities` wraps the Capacities public API with a predictable interface built for AI agents and scripts, with readable output for humans via `--pretty`.
API request and response shapes come from the official `@capacities/api` TypeScript SDK.

Available commands in this release:
- `capacities auth login | logout | status` to verify, store and inspect your API token in the OS keychain.
- `capacities space get` to read the space bound to the active token.
- `capacities space structures` to list structures, property definitions and collections in the space.
- `capacities object get | create | update | delete | create-url` to read, create, update, delete and capture Capacities objects.
- `capacities blocks append | daily-note-append | update | delete` to append blocks or Markdown to objects and daily notes, update a block, and delete a block.
- `capacities media upload | abort` to upload local files via chunked multipart upload (with resume support) and cancel pending upload sessions.
- `capacities objects search` to search objects by title and semantic meaning.
- `capacities objects structure | tag | collection | time` to list object summaries with cursor pagination or `--all` NDJSON streaming.
- `capacities schema [command...]` to print a deterministic JSON manifest of every command, its schemas, exit codes and error codes.
- `capacities completion <bash|zsh|fish|powershell>` to generate dynamic shell tab-completion scripts offline from registered commands and options.
- `capacities doctor [--check-api]` to inspect local CLI versions, `CAPACITIES_API_URL`, OS keychain state, active token source and optional `/space` connectivity.
- `capacities version` and `capacities --version` to print version details.

## Install with npm

Install `@devmarkpro/capacities-cli` globally from the public npm registry (`https://registry.npmjs.org/`).
You do not need Bun installed: npm downloads a matching self-contained native binary via `optionalDependencies`.

```bash
# Install the latest stable release globally
npm install -g @devmarkpro/capacities-cli
capacities --version

# Install a prerelease from the next dist-tag
npm install -g @devmarkpro/capacities-cli@next

# Run without a global install
npx @devmarkpro/capacities-cli --version
bunx @devmarkpro/capacities-cli --version

# Uninstall
npm uninstall -g @devmarkpro/capacities-cli
```

Supported npm targets: macOS ARM64 and x64, Linux x64 and ARM64 (glibc only, not Alpine/musl), and Windows x64.
Keep optional dependencies enabled (do not pass `--no-optional` or `--omit=optional`).
Global installs via `npm`, `npx`, and `pnpm` require Node.js 18 or newer for the small launcher script, and `bunx` also works without Node.js.
On macOS and Linux machines without Node.js on `PATH`, `bun add -g @devmarkpro/capacities-cli` is not supported because the launcher uses `#!/usr/bin/env node`. Use `bunx` or a standalone binary from GitHub Releases instead.

Because `npm` and `bun` fetch tarballs directly over HTTP, they do not set browser quarantine or Mark-of-the-Web flags, so Gatekeeper and SmartScreen prompts are uncommon.
The embedded executables are still unsigned, so corporate MDM, EDR, or Windows Defender heuristics can flag them. See [Releases](docs/releases.md) for signing details and provenance verification.

## Install a release

Standalone downloads, checksum and provenance verification, npm trusted publishing details, and macOS/Windows signing limitations are documented in [Releases](docs/releases.md).

## Install from source

Requires [Bun](https://bun.sh) 1.4.5 or newer (matching `packageManager` in `package.json`).

```bash
git clone https://github.com/devmarkpro/capacities-cli.git
cd capacities-cli
bun install
bun run build
```

This builds a standalone binary at `dist/capacities`.
You can also run directly from source without compiling:

```bash
bun run dev -- --help
```

## Authentication

The CLI reads your personal Capacities API token (`cap-api-...`) in this order:
1. The `CAPACITIES_API_TOKEN` environment variable (works on every platform, including headless environments with no keychain).
2. The OS keychain (macOS Keychain, Windows Credential Manager, or Secret Service on Linux), managed with `auth login` and `auth logout`.

The CLI never accepts a token as a command-line option and never writes a token to a plain-text file.

```bash
# Option 1: environment variable (recommended for agents and CI)
export CAPACITIES_API_TOKEN="cap-api-..."

# Option 2: store in the OS keychain interactively
./dist/capacities auth login --pretty

# Or pipe from standard input
printf '%s\n' "$CAPACITIES_API_TOKEN" | ./dist/capacities auth login --json

# Check active token source and bound space
./dist/capacities auth status --pretty

# Diagnose local setup offline (or pass --check-api to probe GET /space)
./dist/capacities doctor --pretty

# Remove the stored token from the keychain
./dist/capacities auth logout --json
```

## Quickstart

```bash
# Check the CLI version and target Capacities API version
./dist/capacities version --pretty

# Inspect the space bound to your token (JSON by default)
./dist/capacities space get

# Human-readable output
./dist/capacities space get --pretty

# Select specific fields
./dist/capacities space get --fields id,title

# List structures, properties and collections
./dist/capacities space structures --pretty

# Project fields across every structure
./dist/capacities space structures --fields structures.id,structures.title
```

If you prefer human-readable output in interactive shells, add a shell alias instead of an environment variable so agent subprocesses still receive JSON:

```bash
alias cap='./dist/capacities --pretty'
```

### Shell completions

Generate dynamic tab-completion scripts offline from registered commands and options:

```bash
# Bash
eval "$(./dist/capacities completion bash)"

# Zsh
eval "$(./dist/capacities completion zsh)"

# Fish
./dist/capacities completion fish > ~/.config/fish/completions/capacities.fish

# PowerShell
./dist/capacities completion powershell | Out-String | Invoke-Expression
```

Option value completions apply to space-separated flags (for example `--output <TAB>`).

## Agent usage

### Output modes and streams

- JSON is the default whether or not stdout is a terminal (`--json` is accepted as an alias). As an explicit exception, `capacities completion <shell>` writes the raw completion script to stdout by default and returns `{"shell","script"}` when `--json`, `--output json`, or `--output ndjson` is passed, while stderr errors remain JSON by default.
- Pass `--pretty` (or `--output text`) for human-readable tables and fields, and `--output ndjson` for line-delimited JSON.
- Stdout contains only result data. Warnings and errors go to stderr.
- On failure for non-streaming commands, stdout stays empty and the last line of stderr in JSON or NDJSON mode is a single JSON object: `{"error":{"code":"...","message":"...","exitCode":...,"retryable":...,"hint":"...","details":{...},"nextSteps":[...]}}`. When streaming with `--all` fails mid-stream, earlier NDJSON items stay on stdout and stderr carries the error (for HTTP 429, exit code `5` with `details.nextCursor` and `details.retryAfterSeconds` to resume with `--cursor`).
- Non-terminal streams never receive ANSI escape codes, and `NO_COLOR=1` or `TERM=dumb` disables color in terminals.

### Self-discovery with `schema`

`capacities schema` works offline with no token and prints a deterministic JSON manifest covering every command, its effect (`read`, `write`, `destructive`), idempotency, examples, input and output JSON Schemas, global options, exit codes and error codes.

```bash
./dist/capacities schema
./dist/capacities schema space get
./dist/capacities doctor
```

`capacities doctor` runs offline with zero network calls by default and exits `0` when the report completes (`ok: false` with `nextSteps` signals failed checks). Pass `--check-api` to verify live `GET /space` connectivity.

### Semantic exit codes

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

## Specifications

The behavioral contract for output, errors, input, discovery, authentication and commands is maintained in [OpenSpec](openspec/).
See `openspec/specs/` for the full shipped specifications.

## License

MIT. See [LICENSE](LICENSE).
