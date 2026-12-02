# Proposal

GitHub Issue: #1

## Why

Capacities has a public HTTP API and an official TypeScript SDK (`@capacities/api`), but no command line interface.
AI agents work best through a CLI: they can discover commands, pipe results, read exit codes and recover from errors without writing glue code.
This first change sets the tech stack, the project skeleton and the ground rules every later command must follow, so new commands stay consistent instead of each one inventing its own conventions.

The project is a community project.
It is not affiliated with, endorsed by, or maintained by the Capacities team.

## What Changes

- Set up a TypeScript project on Bun, built on commander and the official `@capacities/api` SDK, compiled to a single binary with `bun build --compile`.
- Define the agent interface contract as specs: output modes and streams, the error envelope and semantic exit codes, input handling, safety for mutations, and self-description through `capacities schema`.
- Build the shared agent layer that enforces this contract, so a new command only declares its metadata, input schema, output schema and handler.
- Add token handling: `CAPACITIES_API_TOKEN` works on every platform, and `capacities auth login|logout|status` stores the token in the OS keychain where one is available.
- Ship `capacities space get` and `capacities space structures` as the first real commands, to prove the stack end to end.
- Make the repository AI ready: `AGENTS.md` as the canonical agent guide, `CLAUDE.md` importing it, `.claude/skills` as the real skills folder and `.agents/skills` as a symlink to it, and a contributor skill for adding a command.
- Add open-source project files: a README with a clear non-affiliation notice, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, issue and PR templates.
- Add GitHub Actions CI for pull requests: lint, typecheck, tests on Linux, macOS and Windows, a compiled-binary smoke test, a lockfile registry guard and a Conventional Commits check on the PR title.
- Pin the project to the public npm registry (`.npmrc`, `bunfig.toml`), independent of a contributor's global configuration.

Out of scope: release automation (npm publish, Homebrew, release binaries on tag), commands beyond `space` and `auth`, OAuth, multiple token profiles and an MCP mode.
Each of these comes as its own OpenSpec change.

## Capabilities

### New Capabilities

- `cli-output`: How results reach the caller: output modes, stdout and stderr separation, field selection, pagination, warnings, color and terminal behavior.
- `cli-errors`: The structured error envelope, semantic exit codes, mapping of Capacities API errors, hints and suggested next commands, and rate-limit reporting.
- `cli-input`: How commands accept input: convenience flags, raw JSON bodies from an argument, a file or stdin, local validation, identifier hardening, dry runs and confirmation of destructive actions.
- `cli-discovery`: How the CLI describes itself to agents and humans: help text standards, the `schema` command and its manifest, version information and the non-affiliation notice.
- `authentication`: Where the API token comes from, the precedence between sources, keychain storage, and the `auth` commands.
- `space`: Reading information about the space bound to the API token, through `space get` and `space structures`.

### Modified Capabilities

None. This is the first change in the repository.

## Impact

- New source tree, tests and build configuration in an empty repository.
- New runtime dependencies: `@capacities/api`, `zod` and `commander`.
- New development dependencies: TypeScript, Biome and Lefthook.
- Contributors need Bun at the version pinned in `package.json`.
- The OpenSpec skills folder layout is inverted (`.claude/skills` becomes the real folder). `openspec update --force` was checked against this layout in a scratch copy and keeps it intact.
