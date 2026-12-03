# Proposal

GitHub Issue: Issue #15

## Why

Users and AI agents currently lack dynamic shell tab-completion and a single self-check command to diagnose local CLI setup (versions, `CAPACITIES_API_URL` validity, OS keychain state, token source precedence, and optional live `/space` connectivity). Generating completions directly from the shared `COMMANDS` registry prevents drift as new commands and options are added.

## What Changes

- Add `capacities completion <shell>` via `defineCommand`:
  - Supports `bash`, `zsh`, `fish`, and `powershell`.
  - Generates completion scripts dynamically from the registered `COMMANDS` array, `GROUP_SUMMARIES`, `GLOBAL_OPTIONS`, per-command auto-wired options (`--data`, `--dry-run`, `--yes`), and command schema enum values (such as `--output` and `--mode`).
  - Works completely offline with no token, keychain, or network access, producing byte-for-byte deterministic output using `\n` line endings across runs and platforms.
  - Writes the raw shell completion script to standard output by default (and with `--pretty` or `--output text`) so standard shell setup idioms such as `eval "$(capacities completion zsh)"` work directly, while returning `{"shell":"<shell>","script":"..."}` when `--json`, `--output json`, or `--output ndjson` is explicitly passed. Errors and warnings on standard error still follow the default JSON format unless `--pretty` or `--output text` is requested.
- Add `capacities doctor` via `defineCommand`:
  - Runs offline by default with zero network calls and no background update checks; accepts `--check-api` to verify live `GET /space` reachability.
  - Reports structured JSON by default and a readable ASCII checklist in `--pretty` mode covering CLI/SDK/API versions, runtime, platform, `CAPACITIES_API_URL` source and validity, OS keychain availability (`available`, `unavailable`, or `access_denied`), active token source (`env`, `keychain`, or `none`) with redacted prefix (`cap-api-***` or `***`), optional `/space` reachability (`space` `id` and `title`, or mapped error code and retryability without retrying HTTP 429), per-check `checks[]`, `ok: boolean`, and deduplicated actionable `nextSteps[]` for failed checks.
  - Always exits with code `0` when the diagnostic report completes (`ok: false` signals failed checks), while CLI usage errors (such as unknown flags or invalid `--fields`) still fail with exit code `2`.
- Add a minimal `defaultResultMode?: OutputMode` hook in the shared `defineCommand`, `Output`, and program pipeline so `completion` stays inside `defineCommand`, `capacities schema`, `--fields`, redaction, and error handling without writing directly to stdout or stderr.
- Add unit tests and subprocess e2e tests (from source and compiled binary) covering all four completion shells, missing/unknown shell errors, `--json` and `--fields` on `completion`, offline `doctor`, keychain states, invalid `CAPACITIES_API_URL`, secret redaction, and `doctor --check-api` against `test/e2e/fake-server.ts` (200, 401, 429 without retry, malformed `/space`, and connection failure).

Out of scope: auto-installing completion files into user shell RC directories, automatic CLI self-update or background version checks, dynamic runtime API completion callbacks (such as completing live space or object IDs over the network), modifying or storing keychain credentials, and live-API integration tests.

## Capabilities

### New Capabilities

None. Both commands extend the CLI's existing discovery and output contracts.

### Modified Capabilities

- `cli-discovery`: Expand offline discovery to cover `capacities completion <shell>` and offline `capacities doctor`, and add requirements for dynamic shell completion generation and environment/setup diagnostics.
- `cli-output`: Document an explicit command-level exception in `Output mode selection` for `capacities completion <shell>` (raw completion script by default on stdout, JSON envelope when `--json`, `--output json`, or `--output ndjson` is explicitly passed, while stderr errors and warnings remain JSON by default).

## Impact

- `src/cli/command.ts`, `src/cli/program.ts`, and `src/core/output.ts`: optional `defaultResultMode` support so a command can default stdout to `text` while keeping stderr diagnostics in the requested or default `json` mode.
- `src/commands/completion/generator.ts` and `src/commands/completion/index.ts`: registry-driven shell completion generator and `capacities completion <shell>` command definition.
- `src/commands/doctor/index.ts`: `capacities doctor` diagnostic checks, URL credential masking, secret registration, optional `GET /space` probe, and `--pretty` checklist renderer.
- `src/commands/index.ts`: register `COMPLETION_COMMANDS` and `DOCTOR_COMMANDS` in `COMMANDS`.
- `test/e2e/completion.test.ts`, `test/e2e/doctor.test.ts`, `test/e2e/discovery.test.ts`, unit tests (`src/core/output.test.ts`, `src/cli/program.test.ts`, `src/commands/completion/generator.test.ts`, `src/commands/doctor/index.test.ts`), and `README.md` command list.
- No new runtime or dev dependencies; reuses `@capacities/api`, `zod`, and `commander`.
