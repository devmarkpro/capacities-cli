# Design

## Context

The repository is empty apart from a license, a README stub and the OpenSpec setup.
See proposal.md for the motivation and scope, and the specs in this change for the behavior every command must follow.

Facts that shape the design:

- Capacities publishes `@capacities/api` (MIT, 1.2.0 at the time of writing). It exports a client, a Zod schema for every request and response, the error classes, the error code enum and `PUBLIC_API_VERSION`.
- The SDK client calls the global `fetch` directly. It has no transport injection, no timeout or `AbortSignal`, and does not expose response headers. It also does not export its internal route table.
- The API has tight per-endpoint rate limits, for example 10 requests per 60 seconds on `/space`, and reports them in a `RateLimit: limit=, remaining=, reset=` header.
- A personal token (`cap-api-…`) is bound to one space and does not expire.
- Commander 15 is ESM-only, and it runs under Bun 1.3 and 1.4 and inside a `bun build --compile` binary.
- `Bun.secrets` provides `get`, `set` and `delete` on top of the macOS Keychain, the Windows Credential Manager and libsecret on Linux.

## Goals / Non-Goals

**Goals:**

- A new command needs one declaration and gets help, validation, output modes, errors, dry run and schema entries from the shared layer.
- The agent contract in the specs is enforced by code and tests, not by convention.
- The CLI works the same way from source with Bun and as a compiled binary.

**Non-Goals:**

- Running on Node.js. The npm distribution format is decided in the release change.
- Release automation, code signing and package publishing.
- Automatic retries, caching or offline queues.

## Decisions

### TypeScript on Bun

The CLI is written in strict TypeScript and runs on Bun, pinned through `packageManager` in `package.json` to the latest 1.4.x release.
Bun gives us one toolchain for running, testing, bundling and compiling to a single binary for macOS, Linux and Windows on x64 and arm64.
The main reason for TypeScript is the official SDK: its Zod schemas give us request validation and JSON Schema generation without writing or generating a client.

Alternatives considered:

- Go with cobra and GoReleaser gives 10 to 15 MB binaries and very mature releases. But there is no official Go SDK, so we would generate and maintain our own client and lose the official schemas.
- Rust, Python and Java have the same gap and are further from the official SDK.

The trade-off is binary size: a compiled Bun binary with the SDK is about 86 MB.
We accept it, because most installs go through a package manager once and startup stays at 10 to 20 ms.

### Commander, wrapped by our own command definition

Commander 15 parses arguments (we do not need `@commander-js/extra-typings` because commands are declared with Zod schemas and wired dynamically into Commander).
Commands do not use commander directly.
Each command is a declaration with its path, summary, description, examples, effect, idempotency, input schema, output schema, text renderer and handler.
A registry turns these declarations into the commander tree, the help text and the `schema` manifest, so the three can never drift apart.
Tests iterate over the registry to check that every command meets the help standard in the `cli-discovery` spec.

Commander is configured with `exitOverride` and `configureOutput`, so its parse errors, help and version flow through our output and error layer instead of printing and exiting on their own.

Alternatives considered:

- incur already implements most of the agent contract and is Zod-native. It is pre-1.0 with a large dependency tree, and its defaults (TOON output, errors on stdout) differ from our specs, so we would end up fighting it.
- Stricli has strong typing, but Mark chose commander for its maturity and familiarity among contributors.
- oclif is too heavy for this size of CLI.

### SDK schemas with our own thin transport

We use the SDK for its Zod schemas, types, `CapacitiesApiError.fromResponse` and `PUBLIC_API_VERSION`, and send requests through our own small HTTP client built on `fetch`.
The client adds a timeout through `AbortSignal.timeout`, reads the `RateLimit` header, sends a `User-Agent` that identifies the CLI as a community client, and can describe a request without sending it for `--dry-run`.
A typed route table maps each command to its method, path and SDK schemas.

Responses are validated with the SDK schema.
If a response fails validation, the CLI writes a `response_schema_mismatch` warning and returns the raw data, so a new API field or an SDK that lags behind the API does not break the CLI.

Alternatives considered:

- Calling the SDK client directly cannot support timeouts, rate-limit details or dry runs.
- Replacing the global `fetch` to intercept SDK calls works, but it is hidden behavior that breaks whenever the SDK changes how it calls `fetch`.
- Generating a client from the OpenAPI document duplicates the official types and adds a generator to maintain.

### One invocation pipeline

```mermaid
flowchart LR
    A[argv] --> B[commander parse]
    B --> C[resolve context: output mode, color, timeout]
    C --> D[validate input with Zod]
    D --> E{dry run?}
    E -- yes --> F[describe request]
    E -- no --> G[resolve token and send request]
    G --> H[validate response]
    F --> I[render result to stdout]
    H --> I
    B -. error .-> X[error handler]
    D -. error .-> X
    G -. error .-> X
    X --> Y[render error to stderr and exit with code]
```

Handlers return data and never write to the streams themselves.
Every failure becomes a `CliError` with a code, an exit code, a retryable flag and optional hint, details and next steps.
One top-level handler converts commander errors, `CapacitiesApiError`, timeouts, network errors and unexpected exceptions into a `CliError`, renders it and sets the exit code.
The exit code table and the API error mapping live in one module, which `schema` also reads.

### JSON by default, `--pretty` for humans

Every command writes JSON unless the caller passes `--pretty` (or `--output text`).
Many agent harnesses run commands inside a pseudo-terminal, such as tmux-based multiplexers and IDE terminals, so a CLI that switches format on terminal detection would hand those agents text.
A fixed default makes the output independent of where the CLI runs.
`--json` stays accepted as an alias, because agents often pass it out of habit from tools like `gh`.

There is deliberately no environment variable for the default mode.
Agents inherit the environment of the shell that starts them, so a human's `CAPACITIES_OUTPUT=text` would leak into agent runs.
Humans who always want tables can use a shell alias such as `alias cap='capacities --pretty'`, which non-interactive agent shells do not load.
Terminal detection is still used for color in `--pretty` output.

Alternatives considered:

- Text in a terminal and JSON in a pipe, as `gh` does. It breaks agents that run in a pseudo-terminal.
- An environment variable for the default mode. It leaks from human shells into agent runs.

### Token store behind an interface

Token resolution checks `CAPACITIES_API_TOKEN` first and then a `TokenStore`.
The production store uses `Bun.secrets` with the service name `capacities-cli` and the entry name `api-token`.
When `Bun.secrets` throws because no keychain is available, the store reports itself as unavailable instead of failing token resolution, as the `authentication` spec requires.
Tests use an in-memory store.

Alternatives considered:

- A config file with mode 0600 works everywhere, but the token would sit on disk in plain text. Mark ruled it out.
- Native keychain modules such as `keytar` are unmaintained and complicate compiled binaries.

### API base URL override for tests

`CAPACITIES_API_URL` overrides the API base URL, so end-to-end tests can run against a fake server.
The CLI refuses to send a token to a URL that is not HTTPS, except for `localhost` and `127.0.0.1`.

### Project layout

```text
src/
  bin.ts                 entry point: run the CLI and exit with its code
  cli/                   command registry, commander wiring, global options
  core/                  agent layer: context, output, errors, exit codes, input, fields, schema manifest
  api/                   HTTP client, route table, rate-limit parsing, API error mapping
  auth/                  token resolution and token stores
  commands/              one folder per command group: auth, space, schema, version
test/
  e2e/                   runs the CLI as a subprocess against a fake Capacities server
  fixtures/              API responses taken from the documented examples
scripts/                 repository checks, such as the lockfile registry guard
```

Unit tests sit next to the code as `*.test.ts`.
End-to-end tests spawn the CLI as a separate process and assert on stdout, stderr and the exit code, because that is the interface agents use.
CI runs the same end-to-end suite against the compiled binary as well.

### Tooling

- Biome 2 for linting and formatting, as one tool with one config.
- TypeScript 7 for `tsc --noEmit`, with `strict`, `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`.
- `bun test` for unit and end-to-end tests, with coverage reported in CI.
- Lefthook runs Biome and the typecheck before each commit.
- Conventional Commits for PR titles, enforced in CI, with squash merges so the PR title becomes the commit.
- Dependabot for npm and GitHub Actions updates.

### Continuous integration

GitHub Actions runs on every pull request and on pushes to `main`.
Workflows use least-privilege `permissions` and pin third-party actions to full commit SHAs.

- `lint`: Biome check.
- `typecheck`: `tsc --noEmit`.
- `test`: unit and end-to-end tests on Ubuntu, macOS and Windows.
- `binary`: compile for the runner platform and run the end-to-end smoke suite against the binary.
- `repo-checks`: the lockfile registry guard and `openspec validate --all --strict`.
- `pr-title`: the Conventional Commits check.

Release workflows (npm, Homebrew, release binaries on tag) come in a later change.

### Registry pinning

`.npmrc` and `bunfig.toml` point at `https://registry.npmjs.org/`.
A script fails CI if `bun.lock` references any other registry host.
This keeps a contributor's machine-wide registry, such as a corporate mirror, out of the public lockfile.

### AI-ready repository

- `AGENTS.md` is the single agent guide: stack, commands, layout, the OpenSpec workflow and the rules from the specs.
- `CLAUDE.md` contains only `@AGENTS.md`, so Claude Code and other agents read the same text.
- `.claude/skills` is the real skills folder and `.agents/skills` is a relative symlink to it. `openspec update --force` was tested against this layout and keeps it.
- A contributor skill, `add-command`, walks an agent through adding a command that meets the specs.
- `openspec/config.yaml` gets a project `context` with the constraints that agents cannot infer from the code.

### Naming, affiliation and publishing safeguards

The command is `capacities`, the npm name is `@devmarkpro/capacities-cli`, and the license stays MIT.
The non-affiliation notice appears in the README, the `package.json` description, the root help and `capacities version`.
`package.json` sets `"private": true` until the release change, so nothing can be published by accident.

## Risks / Trade-offs

- [Bun 1.4 is a recent rewrite of the runtime] → Pin the exact version, run CI on all three platforms, and move to a newer patch only through Dependabot PRs that pass CI.
- [`Bun.secrets` behavior differs across platforms, especially headless Linux] → The environment variable is the baseline everywhere, keychain errors become `keychain_unavailable`, and the token store has its own tests.
- [The SDK schemas can lag behind the live API] → Response validation warns and passes the raw data through instead of failing.
- [Our route table can drift from the API] → Fixtures come from the documented examples, and an API drift check is planned with the release change.
- [The 86 MB binary is large] → Acceptable for now. `--bytecode` and the experimental `--trim` are evaluated in the release change.
- [TypeScript 7 is the new native compiler] → If it misbehaves with a dependency's types, we pin the last 5.x release, and the rest of the design stays the same.

## Migration Plan

Not applicable. This is the first change and nothing is released yet.

## Open Questions

- Should the npm package ship a JavaScript bundle that needs Bun, or platform binaries through `optionalDependencies`? This is decided in the release change and does not affect the skeleton.
- Is the `devmarkpro` npm scope registered? It only matters once we publish.
