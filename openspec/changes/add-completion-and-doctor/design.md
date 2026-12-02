# Design

## Context

See `proposal.md` for motivation and scope, and the delta specs under `specs/` for the observable CLI contract.

Every command in `capacities-cli` is registered via `defineCommand` (`src/cli/command.ts`) and executed through `runCli` (`src/cli/program.ts`), which owns argument parsing, `--fields` validation, confirmation, `Output` formatting (`src/core/output.ts`), and `CliError` serialization. API requests go through `CapacitiesHttpClient` (`src/api/client.ts`) and `API_ROUTES` (`src/api/routes.ts`) backed by `@capacities/api` Zod schemas.

Two requirements in Issue #15 shape this design:
1. `capacities completion <shell>` must reflect every registered command, group, local option, auto-wired option (`--data`, `--dry-run`, `--yes`), and global option dynamically without drifting from `COMMANDS`, and must output a raw shell script by default so `eval "$(capacities completion zsh)"` and shell completion loaders work directly while keeping errors JSON on stderr.
2. `capacities doctor` must stay strictly offline by default, classify OS keychain and token state read-only without leaking secrets, optionally probe `GET /space` via `CapacitiesHttpClient` only when `--check-api` is set, and exit `0` whenever the diagnostic report completes (`ok: true | false`).

## Goals / Non-Goals

**Goals:**
- Keep both `completion` and `doctor` inside the shared `defineCommand` registry and `runCli` pipeline so `capacities schema`, `--help`, `--fields`, redaction, and `CliError` handling work uniformly.
- Make `capacities completion <shell>` derive its full command tree and enumerated value candidates directly from `context.commands`, `context.groupSummaries`, `GLOBAL_OPTIONS`, and command input JSON Schemas at runtime.
- Reuse `validateApiBaseUrl`, `CapacitiesHttpClient`, `API_ROUTES.spaceGet`, `getSpaceResponseSchema`, `CLI_VERSION`, `SDK_VERSION`, and `PUBLIC_API_VERSION` in `capacities doctor` without duplicating API types or URL rules.
- Ensure zero secret leakage, safe shell escaping, and consistent behavior across macOS, Linux, and Windows.

**Non-Goals:**
- Modifying user shell configuration files or auto-installing completion scripts on disk.
- Background update checks or unrequested network traffic during `capacities doctor`.
- Dynamic runtime shell callbacks that query the Capacities API on Tab press.
- Any departure from `CapacitiesHttpClient` for API reachability checks.

## Decisions

### 1. Command-level `defaultResultMode` inside `defineCommand` and `Output`
- **Decision:** Add an optional `readonly defaultResultMode?: OutputMode` property on `CommandDefinition` (`src/cli/command.ts`). Extend `Output` (`src/core/output.ts`) with an optional `resultMode: OutputMode = mode` constructor parameter so `Output.result(...)` formats stdout using `resultMode` while `Output.warning(...)` and `Output.error(...)` continue using `mode`. In `runCli` (`src/cli/program.ts`), detect whether the caller passed an explicit output flag (`output !== undefined || json === true || pretty === true`), resolve `resultMode = hasExplicitOutput ? mode : (def.defaultResultMode ?? mode)`, and check `resultMode === "text"` when deciding whether `--fields` emits `fields_ignored_in_text_mode` and prints text instead of JSON projection.
- **Departure from standard `defineCommand` default:** Normally `defineCommand` defaults both stdout and stderr to `json` unless `--pretty` or `--output text` is passed. `capacities completion <shell>` sets `defaultResultMode: "text"`, so stdout defaults to the raw completion script while stderr keeps the `cli-errors` JSON format unless the caller passes `--pretty` or `--output text`, and stdout switches to `{"shell","script"}` when `--json`, `--output json`, or `--output ndjson` is passed.
- **Alternatives considered:**
  - *Writing to `runtime.stdout` directly inside the `completion` handler:* rejected because it bypasses `Output` redaction, `--json`, `--fields`, and the rule that handlers never write directly to stdout or stderr.
  - *Handling `completion` as a special pre-Commander flag like `--version`:* rejected because it would lose `capacities schema completion`, `CommandDefinition` metadata validation, and uniform error handling.

### 2. Registry-driven shell completion generator (`src/commands/completion/generator.ts`)
- **Decision:** Build a pure deterministic intermediate command tree from `context.commands`, `context.groupSummaries`, `GLOBAL_OPTIONS`, and each command's effective options (explicit `def.options` plus auto-wired `DATA_OPTION`, `DRY_RUN_OPTION`, and `YES_OPTION`, matching `buildCommandManifestEntry` in `src/cli/manifest.ts`). Extract enumerated candidates automatically from `z.toJSONSchema(def.input, { io: "input", unrepresentable: "any" })` (for example `objects time --mode` values `createdAt`/`lastUpdated` and `completion <shell>` values `bash`/`zsh`/`fish`/`powershell`) plus `OUTPUT_MODES` for `--output`. Sort groups, subcommands, and options with `compareCodeUnits` so output is deterministic across locales and platforms.
- **Shell renderers:** Render four templates (`bash`, `zsh`, `fish`, `powershell`) from the same intermediate tree:
  - `bash`: `complete -F _capacities_completions capacities` walking non-option words (`COMP_WORDS` before `COMP_CWORD`) to pick the active command/group path and suggest subcommands, flags, or enum values.
  - `zsh`: `#compdef capacities` header with `_capacities` completion function plus an inline registration guard so both `fpath` autoloading and `eval "$(capacities completion zsh)"` work without failing on non-interactive load.
  - `fish`: `complete -c capacities ...` rules guarded by custom `__capacities_cmd_path` and `__capacities_path_is` helpers (plus value-flag skips for space-separated `--flag <value>` completion) with short option descriptions.
  - `powershell`: `Register-ArgumentCompleter -Native -CommandName capacities -ScriptBlock { ... }` parsing command path tokens and returning `System.Management.Automation.CompletionResult` items for subcommands, flags, and enum values (space-separated `--flag <value>` form).
- **Alternatives considered:**
  - *Hardcoding command and flag lists per shell:* rejected because future command or option additions would silently go stale.
  - *Using an external npm completion package:* rejected to keep zero new runtime dependencies and avoid diverging from `CommandDefinition` metadata.

### 3. `capacities doctor` architecture (`src/commands/doctor/index.ts`)
- **Decision:** Keep `doctor` as a standard read-only `defineCommand` (`effect: "read"`, `idempotent: true`, default `json` stdout mode) that exits with `0` whenever the diagnostic report completes, reporting overall health in `ok: boolean`, per-check records in `checks[]` (`apiUrl`, `keychain`, `auth`, `api`), and deduplicated `nextSteps[]` for failed checks. CLI invocation errors (unknown flags, invalid `--fields`, invalid `--timeout`) still abort in `runCli` with exit code `2`.
- **Check evaluation flow:**
  1. **Versions & platform:** Read `CLI_VERSION`, `SDK_VERSION`, `PUBLIC_API_VERSION`, `Bun.version`, and `${process.platform}-${process.arch}`.
  2. **`apiUrl` check:** Inspect `context.runtime.env.CAPACITIES_API_URL`. If unset/empty, report `source: "default"` and `DEFAULT_CAPACITIES_API_URL`. Otherwise validate with `validateApiBaseUrl(rawUrl)` (`src/api/client.ts`); on failure, mark `apiUrl.valid: false`, status `"fail"`, and add a `nextSteps` hint explaining HTTPS / localhost rules. Mask any URL userinfo before storing `apiUrl.value`.
  3. **`keychain` and `auth` checks:** Check `CAPACITIES_API_TOKEN` first (without mutating keychain state). Probe `context.runtime.tokenStore.get()` read-only inside `try/catch` to classify `keychain.status` as `"available"` (`hasToken` boolean), `"unavailable"` (`KeychainUnavailableError`), or `"access_denied"` (`KeychainAccessError`). If `CAPACITIES_API_TOKEN` is set, `auth.source` is `"env"`, `auth` status is `"pass"`, and a missing or denied keychain reports `"warn"` rather than `"fail"` so headless environments pass cleanly (`ok: true`). If no env token exists and keychain has a token, `auth.source` is `"keychain"` (`"pass"`). If no token is available, `auth.source` is `"none"` and `auth` is `"fail"` (and `keychain` is `"fail"` when `access_denied`), populating `nextSteps` with `capacities auth login`.
  4. **`api` check (`--check-api`):** When `--check-api` is false or omitted, record `api.checked: false` and status `"skipped"` with zero network calls. When `--check-api` is true and both `apiUrl.valid` and an active token are present, construct `CapacitiesHttpClient` (`src/api/client.ts`) and send a single `client.callRoute(API_ROUTES.spaceGet)` request, validating `{ id, title }` with `getSpaceResponseSchema.pick({ id: true, title: true })` (matching `auth status`). Catch `CliError` into a failed `api` check carrying `errorCode`, `retryable`, and `details.retryAfterSeconds` (if `rate_limited`), without retrying HTTP 429. If prerequisites fail (`!apiUrl.valid` or `auth.source === "none"`), skip the request (`api.checked: false`, status `"skipped"`).
- **Alternatives considered:**
  - *Returning exit code 1 when `ok: false`:* rejected to preserve `cli-output` and `cli-errors`, where non-zero exit codes strictly imply empty stdout and a JSON error envelope on stderr.
  - *Checking API reachability automatically whenever a token is present:* rejected to avoid unexpected network traffic and rate-limit consumption on every diagnostic run.

### 4. Security, Redaction, and Cross-Platform Considerations (macOS, Linux, Windows)
- **Secret redaction:** Call `context.output.registerSecret(...)` on both `CAPACITIES_API_TOKEN` (also registered in `runCli`) and any token read from `context.runtime.tokenStore.get()` before any formatting or network call. Derive `auth.tokenPrefix` as `"cap-api-***"` when the token starts with `"cap-api-"` and `"***"` otherwise, so non-standard tokens are never partially exposed either.
- **URL credential masking:** If `CAPACITIES_API_URL` parses as a URL containing `username` or `password`, replace `username` and `password` with `"***"` (or strip credentials when invalid) before writing `apiUrl.value` or error hints, so basic-auth credentials in proxy/dev URLs never appear in diagnostic output.
- **Cross-platform output and shell safety:**
  - Completion scripts always join lines with `"\n"` (never OS-dependent `\r\n`) so scripts generated on Windows or Linux work cleanly in WSL/POSIX shells and PowerShell alike.
  - Escape single quotes and backticks properly per target shell (`'...'` POSIX single-quote escaping for bash/zsh/fish, `''` escaping inside PowerShell single-quoted strings).
  - Keep `capacities doctor --pretty` output pure ASCII (`[PASS]`, `[WARN]`, `[FAIL]`, `[SKIP]`) and let `Output` strip ANSI escapes and control sequences whenever streams are not terminals or `NO_COLOR` / `TERM=dumb` is set.
  - Keep `nextSteps` commands platform-neutral (`capacities auth login`, `capacities doctor --check-api`).

## Risks / Trade-offs

- **[Risk] Shell completion syntax varies across bash, zsh, fish, and PowerShell without all four shells installed in every CI runner** -> Keep generated shell syntax minimal, POSIX/standard-compliant, and covered by unit snapshot/structural tests plus `bash -n` syntax validation when `bash` is available in the test environment.
- **[Risk] Calling `tokenStore.get()` in `capacities doctor` could trigger an OS keychain unlock prompt on interactive macOS/Linux desktops if a token is stored in a locked keychain** -> Handle `KeychainUnavailableError` and `KeychainAccessError` explicitly, isolate subprocess tests with `CAPACITIES_NO_KEYCHAIN=1`, and test locked/denied behavior in-process with mock `TokenStore` implementations.
- **[Risk] Adding a `cli-output` exception for `completion` weakens the "JSON by default everywhere" rule if overused** -> Scope `defaultResultMode` strictly to `CommandDefinition` with an explicit spec requirement limited to `capacities completion`, keeping every API and diagnostic command JSON by default and keeping `completion` stderr JSON by default.
