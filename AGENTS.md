# AGENTS.md

`capacities-cli` is a community command line interface for the Capacities public HTTP API.
It is not affiliated with, endorsed by, or maintained by Capacities.
Never use the `@capacities` npm scope or wording that suggests an official tool.
The Capacities logo may appear in documentation only for visual attribution alongside a prominent community non-affiliation notice.

## Start here (mandatory before any action)

**Before making any plan, edit, command addition, or pull request, read `CONTRIBUTING.md` and `AI_POLICY.md` in full.**
`CONTRIBUTING.md` defines the repository's Spec-Driven Development (OpenSpec) lifecycle, archive-after-merge policy, GitHub issue requirement, checks, and PR process.
`AI_POLICY.md` defines the human accountability, disclosure, and quality rules for AI-assisted contributions.
Also check `openspec/specs/` (shipped specs) and `openspec/changes/` (active changes) before modifying CLI behavior.

## Stack

- Runtime and package manager: Bun 1.4.5 (pinned in `package.json` `packageManager`)
- Language: strict TypeScript 7 (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`)
- CLI and schemas: Commander 15, Zod 4, `@capacities/api` (official SDK schemas, error classes and `PUBLIC_API_VERSION`)
- Linter and formatter: Biome 2
- Git hooks: Lefthook (runs Biome and TypeScript on pre-commit)

## Commands

Run everything from the repository root:

```bash
bun run dev -- --help       # Run the CLI from source
bun run dev -- schema       # Print the machine-readable schema manifest
bun run lint                # Run Biome checks
bun run format              # Auto-format and apply safe Biome fixes
bun run typecheck           # Run tsc --noEmit
bun run check:lockfile      # Confirm bun.lock only uses registry.npmjs.org
bun run check:specs         # Validate active and archived OpenSpec artifacts (--strict)
bun run test:unit           # Run unit tests in src/ and scripts/
bun run test:e2e            # Run subprocess e2e tests against the fake server
bun run test:coverage       # Run all tests and write text + LCOV coverage to coverage/
bun test                    # Run all unit and e2e tests
bun run build               # Compile a standalone binary to dist/capacities
bun run test:binary         # Compile and run e2e tests against dist/capacities
bun run check:coverage      # Verify coverage/lcov.info meets the >=90% line coverage threshold
bun run check               # Run lint, typecheck, lockfile check, OpenSpec check and full test suite
```

## Project layout

```text
src/
  bin.ts                    CLI entrypoint
  version.ts                CLI and SDK version constants
  cli/                      Command definitions, registry, Commander wiring, manifest builder, runtime
  core/                     Agent layer: context, output, errors, exit codes, input, fields, confirm, dry-run, redaction
  api/                      Thin fetch client, route table, RateLimit parsing, API error mapping
  auth/                     Token resolution, TokenStore interface, Bun.secrets and in-memory stores
  commands/                 Command groups: auth, blocks, completion, doctor, media, object, objects, schema, space, version (registered in index.ts)
test/
  fixtures/                 API response fixtures validated against @capacities/api schemas
  e2e/                      Fake Capacities server and subprocess test runner
scripts/                    Repository guard scripts (lockfile registry check, OpenSpec validation)
openspec/                   Specs, project config (config.yaml) and change proposals (source of truth for CLI behavior)
.agents/                    Shared review guidelines (review-guidelines.md), generic & Antigravity agents (agents/), and skills symlink
.claude/                    Claude Code skills (skills/) and project subagents (agents/)
.cursor/                    Cursor project subagents (agents/)
.opencode/                  OpenCode project subagents (agents/)
.codex/                     Codex project custom agents (agents/)
```

## OpenSpec workflow

Follow the full lifecycle in `CONTRIBUTING.md`:
- Behavioral changes start in `openspec/changes/<change-name>/` (`openspec-explore` → `openspec-propose` → plan review → `openspec-apply-change` → `openspec-update-change` if scope shifts → PR/merge → `openspec-archive-change`).
- Link the GitHub issue in `proposal.md` and set `x-issue: <N>` in `.openspec.yaml`.
- Archive changes **only after the PR is merged to `main`** (never archive before merge).
- Do not hand-edit generated OpenSpec skills under `.claude/skills/openspec-*`; configure rules in `openspec/config.yaml`.
- When adding a command, follow the `add-command` skill in `.claude/skills/add-command/SKILL.md`.
- Use Conventional Commits for commits and PR titles, and never commit directly to `main`.

## Mandatory PR review before opening a pull request

Before opening or updating any pull request, **run the `pr-reviewer` subagent** (fresh context, read-only) against your branch diff and linked GitHub issue:

- Claude Code: delegate to the `pr-reviewer` subagent in `.claude/agents/pr-reviewer.md`.
- Cursor: delegate to the `pr-reviewer` subagent in `.cursor/agents/pr-reviewer.md` (or `/pr-reviewer`).
- OpenCode: delegate to the `pr-reviewer` subagent in `.opencode/agents/pr-reviewer.md`.
- Codex: spawn the `pr-reviewer` custom agent in `.codex/agents/pr-reviewer.toml`.
- Google Antigravity (`agy`) / generic harnesses: invoke the `pr-reviewer` custom agent in `.agents/agents/pr-reviewer.md` (backed by `.agents/review-guidelines.md`).

Every PR must have a linked GitHub issue (`Closes #N`, `Fixes #N`, or `Refs #N`).
Resolve all blocking and medium findings from `pr-reviewer` before opening or requesting merge on the PR.

## Agent contract rules

The primary users of this CLI are AI agents; humans are served through `--pretty`.
Every command must satisfy the `cli-output`, `cli-errors`, `cli-input` and `cli-discovery` specs:

- Output defaults to compact JSON on stdout whether or not stdout is a terminal. Never read output mode from an environment variable.
- Stdout carries only result data. Warnings, errors and prompts go to stderr. On failure, stdout stays empty and the last line of stderr in JSON/NDJSON mode is `{"error":{...}}`.
- Handlers return data and never write directly to stdout or stderr.
- Never write ANSI escape sequences to non-terminal streams, or when `NO_COLOR` is set or `TERM=dumb`.
- Exit codes follow the fixed table in `src/core/exit-codes.ts` (0 success, 1 general, 2 usage/invalid input, 3 auth/scope, 4 not found, 5 rate limited, 6 quota reached, 7 network/timeout, 8 server error, 9 confirmation required).
- Never accept API tokens as CLI arguments or options, and never print a token beyond its `cap-api-` prefix.
- Never retry HTTP 429 automatically; report `rate_limited` with `retryable: true` and `details.retryAfterSeconds`.
- Validate all inputs locally with Zod before sending any API request, and wrap identifiers with `identifier(...)` from `src/core/input.ts`.
- Commands that send a request body accept `--data <inline|@file|->` and fail on conflicts with convenience flags.
- Commands that send mutating API requests support `--dry-run`; destructive commands require `--yes` when non-interactive.
- API request and response shapes come from `@capacities/api` schemas. Never hand-write API types.
- Automated tests must run against `test/e2e/fake-server.ts`, never against the live Capacities API (the live API has tight rate limits such as 10 requests per minute).
- Keep `.npmrc` and `bunfig.toml` pinned to `https://registry.npmjs.org/`. Never commit a `bun.lock` referencing another registry.
- Keep all code, tests and scripts compatible with macOS, Linux and Windows.
