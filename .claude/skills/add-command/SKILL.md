---
name: add-command
description: Add a new command to capacities-cli that satisfies the agent contract (cli-output, cli-errors, cli-input, cli-discovery) and uses @capacities/api SDK schemas. Use when implementing a new CLI command or endpoint in this repository.
license: MIT
metadata:
  author: capacities-cli
  version: "1.0"
---

# Add a Command to capacities-cli

Use this workflow whenever adding a new command to `capacities-cli`.
Every command goes through the shared command registry and agent layer so help text, validation, output modes, errors, dry run, confirmation and `capacities schema` stay in sync automatically.

## Prerequisites

1. Check that an OpenSpec change exists for the new command (see `openspec/changes/`).
If the command changes any rule in `cli-output`, `cli-errors`, `cli-input` or `cli-discovery`, update those specs in the change first.
2. Inspect `@capacities/api` (`node_modules/@capacities/api/dist/index.d.ts`) to find the official request and response Zod schemas.
Never hand-write API types when the SDK provides a schema.

## Steps

### 1. Add the API route (if the command calls the Capacities API)

Add an entry to `API_ROUTES` in `src/api/routes.ts` with:
- `method`: `"GET" | "POST" | "PATCH" | "PUT" | "DELETE"`
- `path`: API endpoint path (for example `"/space"`)
- `responseSchema`: the Zod response schema imported from `@capacities/api`

Responses are validated by `CapacitiesHttpClient.callRoute()`.
If the API returns an unexpected shape, the client emits a `response_schema_mismatch` warning to stderr and returns the raw data instead of failing.

### 2. Declare the command with `defineCommand`

Create or update the command group module under `src/commands/<group>/index.ts` (follow `src/commands/space/index.ts` as the reference).

Provide every required field on `defineCommand(...)`:
- `path`: command path segments (for example `["space", "get"]`)
- `summary`: concise one-line summary
- `description`: what the command does and when to use it
- `effect`: `"read"`, `"write"` or `"destructive"`
- `idempotent`: boolean
- `supportsDryRun`: defaults to `true` for non-read commands; set `false` only for local-only commands that do not send a mutating API request
- `acceptsData`: set `true` on any command that sends a JSON request body so `--data <inline|@file|->` is wired automatically
- `arguments` / `options` / `environment`: metadata shared by Commander help and `capacities schema`
- `examples`: at least one runnable example with `command` and `description`
- `input`: Zod schema for arguments, options and body fields; wrap identifier fields with `identifier(...)` from `src/core/input.ts`
- `output`: Zod schema for the JSON result (SDK response schema for API reads; include `changed: z.boolean()` for mutations)
- `renderText(data, style)`: human-readable renderer for `--pretty` using `formatFields` or `formatTable` from `src/core/style.ts`
- `run(input, context)`: handler returning data only (never write directly to stdout or stderr; use `context.output.warning(...)` for warnings)

For API calls inside `run`:
1. Resolve the token:
   - For read-only commands, call `requireToken(context.runtime.env, context.runtime.tokenStore)`.
   - For mutating commands that support `--dry-run`, skip requiring a token when `context.dryRun` is true (use `context.dryRun ? undefined : (await requireToken(context.runtime.env, context.runtime.tokenStore)).token`) so `--dry-run` validates input and describes the request without needing credentials or network access.
2. Construct `new CapacitiesHttpClient({ token, version: CLI_VERSION, timeoutMs: context.timeoutMs, baseUrl: resolveApiBaseUrl(context.runtime.env), dryRun: context.dryRun, fetch: context.runtime.fetch, onWarning: (warning) => context.output.warning(warning) })`.
3. Call `client.callRoute(API_ROUTES.<routeName>, ...)` and return its result. In `--dry-run` mode, `CapacitiesHttpClient` intercepts any request (never touching the network) and throws `DryRunInterrupt`, which the pipeline catches and formats.

Do not handle `--fields`, `--output`, `--pretty`, `--json`, `--dry-run` interception or `--yes` confirmation inside `run`.
The command pipeline in `src/cli/program.ts` enforces all of them automatically.

### 3. Register the command

Export the command array from `src/commands/<group>/index.ts` and spread it into `COMMANDS` in `src/commands/index.ts`.
If you added a new top-level command group, add its summary to `GROUP_SUMMARIES` in `src/commands/index.ts` so both Commander help and `capacities schema` include it.

### 4. Add fixtures and end-to-end tests

1. Add a fixture response validated against the SDK schema to `test/fixtures/api.ts`.
2. Add the route handler to `test/e2e/fake-server.ts` (never hit the live Capacities API in automated tests).
3. Add subprocess tests under `test/e2e/<group>.test.ts` covering:
   - JSON output matching the fixture and declared output schema
   - `--pretty` text output without ANSI codes when piped
   - `--fields` selection and unknown-field rejection (remember `--fields` validates paths against the command's `output` Zod schema; open/record schemas accept any path except prototype-pollution keys)
   - `--dry-run` and `--data` (for body/mutating commands) and `--yes` / exit code 9 (for destructive commands; note agents should prefer `error.details.argv` over shell-formatted `nextSteps[].command` for exact re-execution). See the fixture destructive command in `src/cli/program.test.ts` for reference.
   - error cases (for example missing or invalid token, never leaking the token)
4. Update `test/e2e/discovery.test.ts` expected sorted command list if needed.

### 5. Verify

Run all checks:

```bash
bun run check
bun run test:binary
openspec validate --all --strict
```

Confirm `src/commands/registry.test.ts` passes and `bun run dev -- schema <your command>` outputs the expected entry.
