# Tasks

## 1. Shared Command Output Default Infrastructure

- [x] 1.1 Extend `CommandDefinition` (`src/cli/command.ts`), `Output` (`src/core/output.ts`), and `runCli` (`src/cli/program.ts`) with optional `defaultResultMode?: OutputMode` so commands can default stdout to `text` while keeping stderr warnings/errors in the requested or default `json` mode and honoring explicit `--json`, `--output`, `--pretty`, and `--fields`; verify with unit tests in `src/core/output.test.ts` and `src/cli/program.test.ts`.

## 2. Shell Completions (`capacities completion <shell>`)

- [x] 2.1 Implement the registry-driven completion generator (`src/commands/completion/generator.ts`) supporting `bash`, `zsh`, `fish`, and `powershell` from `context.commands`, `context.groupSummaries`, `GLOBAL_OPTIONS`, auto-wired command options (`--data`, `--dry-run`, `--yes`), and Zod schema enum values with deterministic `\n` output and shell-safe escaping; verify with unit tests in `src/commands/completion/generator.test.ts` (including dynamic reflection on synthetic commands and `bash -n` syntax validation when `bash` is available).
- [x] 2.2 Implement `capacities completion <shell>` via `defineCommand` (`src/commands/completion/index.ts`) with `defaultResultMode: "text"` and register `COMPLETION_COMMANDS` in `src/commands/index.ts`; verify `capacities schema completion` and `capacities completion --help`, and document `capacities completion` in `README.md`.
- [x] 2.3 Add subprocess end-to-end tests in `test/e2e/completion.test.ts` asserting stdout, stderr, and exit codes across `bash`, `zsh`, `fish`, and `powershell`, deterministic output, `--json`, `--pretty`, `--fields` (both with `--json` and raw default), missing shell argument (exit code 2), and unknown shell error (`invalid_input`, exit code 2).

## 3. Environment Diagnostics (`capacities doctor`)

- [x] 3.1 Implement `capacities doctor` (`--check-api`) via `defineCommand` (`src/commands/doctor/index.ts`) and register `DOCTOR_COMMANDS` in `src/commands/index.ts`, covering offline versions/runtime/platform, `CAPACITIES_API_URL` validation and userinfo credential masking, read-only keychain probing (`available`, `unavailable`, `access_denied`), token source resolution and secret registration (`env`, `keychain`, `none` with `cap-api-***` or `***` prefix), opt-in live `GET /space` check via `CapacitiesHttpClient` (`getSpaceResponseSchema`), `--pretty` ASCII checklist, and deduplicated `nextSteps`; document `capacities doctor` in `README.md`.
- [x] 3.2 Add unit/in-process tests in `src/commands/doctor/index.test.ts` covering `MemoryTokenStore`, `UnavailableTokenStore`, `KeychainAccessError` with and without `CAPACITIES_API_TOKEN`, URL credential masking, and non-standard token redaction.
- [x] 3.3 Add subprocess end-to-end tests in `test/e2e/doctor.test.ts` asserting stdout, stderr, and exit codes for offline healthy headless setup, missing token (`ok: false`), invalid/insecure `CAPACITIES_API_URL`, `--pretty`, `--fields`, secret redaction (including API-echoed tokens), and `--check-api` against `test/e2e/fake-server.ts` (HTTP 200, HTTP 401, HTTP 429 single-request no-retry, malformed `/space`, connection failure, and skipped network call when prerequisites fail).

## 4. Discovery Integration, Verification, and Review

- [x] 4.1 Update `test/e2e/discovery.test.ts` expected sorted command list to include `completion` and `doctor`, and verify `src/commands/registry.test.ts` and `capacities schema` output pass.
- [x] 4.2 Run `bun run check` (lint, typecheck, lockfile registry guard, OpenSpec strict validation, unit and e2e tests) and `bun run test:binary` against the compiled binary and verify all checks pass cleanly.
- [x] 4.3 Run the read-only `pr-reviewer` subagent (`.agents/review-guidelines.md`) in a fresh context against the branch diff and Issue #15, and resolve all blocking and medium findings.

## Workflow follow-up

- Open a pull request targeting `main` with a Conventional Commits title, `Closes #15`, and the PR template (including AI assistance disclosure), and wait for CI checks to pass.
- Archive the OpenSpec change (`openspec-archive-change` or `openspec archive add-completion-and-doctor --yes`) only after the pull request is merged to `main`.
