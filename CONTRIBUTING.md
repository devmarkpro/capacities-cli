# Contributing to capacities-cli

Thanks for your interest in contributing.
`capacities-cli` is a community project and is not affiliated with, endorsed by, or maintained by Capacities.

## Prerequisites

- [Bun](https://bun.sh) 1.4.5 (pinned in `package.json` under `packageManager`)
- [Node.js](https://nodejs.org) 24 with npm (needed for the npm launcher, tarball staging, and install smoke tests in `bun run check`)
- [OpenSpec CLI](https://github.com/Fission-AI/OpenSpec) 2.0.0 (`openspec`, or invoked automatically via `bun run check:specs`)

## Local setup

```bash
git clone https://github.com/devmarkpro/capacities-cli.git
cd capacities-cli
bun install
bunx lefthook install
```

`.npmrc` and `bunfig.toml` pin the public npm registry (`https://registry.npmjs.org/`).
Do not commit a `bun.lock` that points at another registry; `bun run check:lockfile` enforces this locally and in CI.

## Build and run from source

Compile a standalone binary to `dist/capacities`:

```bash
bun run build
./dist/capacities --help
```

Or run directly from TypeScript source without compiling:

```bash
bun run dev -- --help
```

## Spec-Driven Development (OpenSpec workflow)

`capacities-cli` uses Spec-Driven Development with [OpenSpec](https://openspec.dev/) under the standard `spec-driven` schema and `core` skill profile.
`openspec/specs/` is the source of truth for shipped behavior, `openspec/changes/<name>/` holds in-flight proposals and delta specs, and `openspec/changes/archive/` keeps the history of shipped changes.

### When a change needs OpenSpec

- Observable behavior changes (new or modified commands, flags, exit codes, output shapes, authentication, error mapping, or agent contract changes) require an OpenSpec change under `openspec/changes/<change-name>/`.
- Non-behavioral maintenance (dependency bumps, typo fixes, doc edits, or one-line bug fixes whose spec and test already exist) only needs a GitHub issue and PR. For pure refactors or tooling changes tracked in OpenSpec, set `skip_specs: true` in `.openspec.yaml`.
- Keep one logical capability change per OpenSpec folder and split large multi-capability work at capability boundaries.

### Full change lifecycle

1. Open or reference a GitHub issue first. Every PR must link to a GitHub issue (`Closes #N`, `Fixes #N`, or `Refs #N`).
2. Explore (`openspec-explore`, optional) when requirements or tradeoffs are unclear before drafting artifacts.
3. Propose (`openspec-propose`) by creating `openspec/changes/<change-name>/` with `proposal.md`, `specs/<capability>/spec.md`, `design.md` (when needed), and `tasks.md`. Link the GitHub issue in `proposal.md`, record `x-issue: <N>` in `.openspec.yaml`, and review the plan before writing code.
4. Implement (`openspec-apply-change`, fresh session recommended) on a feature branch (never commit directly to `main`), checking off tasks in `tasks.md` as each verification passes. Follow `.claude/skills/add-command/SKILL.md` when adding a CLI command. Keep API types grounded in `@capacities/api` Zod schemas and run automated tests against `test/e2e/fake-server.ts`, never the live Capacities API.
5. Revise the plan (`openspec-update-change`) when implementation reveals a better design or a needed spec adjustment, instead of drifting silently from the spec.
6. Verify and review before opening a PR. Run `bun run check` (which includes `check:specs`) and `bun run test:binary`, then run the read-only `pr-reviewer` subagent (`.agents/review-guidelines.md`) in a fresh context window. `pr-reviewer` checks GitHub issue alignment, OpenSpec completeness/correctness/coherence, architecture, security/test integrity, and simplicity.
7. Open the PR and merge. The PR carries both the active OpenSpec change folder (`openspec/changes/<name>/`) and the code side by side so reviewers can inspect intent, delta specs, and implementation together.
8. Archive after merge (`openspec-archive-change`, or `openspec archive <name> --yes`). Only archive after the PR is merged into `main`, so `openspec/specs/` always describes shipped behavior. Archiving merges delta specs into `openspec/specs/` and moves the change folder into `openspec/changes/archive/YYYY-MM-DD-<name>/` in a small follow-up commit or PR. Use `openspec-sync-specs` only when a long-running change needs to sync specs early for parallel work.

Do not hand-edit generated OpenSpec skills under `.claude/skills/openspec-*`.
Put project-wide workflow rules in `openspec/config.yaml` and `AGENTS.md`, and run `openspec update` after upgrading the OpenSpec CLI.

## Checks to run before opening a PR

```bash
bun run check
bun run test:binary
```

Individual commands:

```bash
bun run lint             # Biome lint and format check
bun run format           # Auto-format with Biome
bun run typecheck        # TypeScript strict check
bun run check:lockfile   # Verify bun.lock only uses registry.npmjs.org
bun run check:specs      # Run openspec validate --all --strict and --archived --strict
bun run test:unit        # Unit tests
bun run test:e2e         # Subprocess end-to-end tests from source
bun run test:coverage    # Run all tests with text + LCOV coverage output
bun run check:coverage   # Verify coverage/lcov.info meets the >=90% line coverage gate
bun run test:binary      # Compile dist/capacities and run end-to-end tests against it
```

Lefthook runs Biome and `tsc --noEmit` automatically before each commit.

## Commit messages and pull requests

- Every pull request must link to a GitHub issue (`Closes #N`, `Fixes #N`, or `Refs #N`).
- Run the read-only `pr-reviewer` agent (`.agents/review-guidelines.md`, available for `.agents/` / Antigravity, `.claude/`, `.cursor/`, `.opencode/`, and `.codex/`) before opening a PR and resolve all blocking and medium findings.
- Use [Conventional Commits](https://www.conventionalcommits.org/) for commits and PR titles (for example `feat(space): add space get command` or `fix(api): parse Retry-After HTTP dates`).
- CI checks PR titles against Conventional Commits because pull requests are squash-merged.
- Open pull requests from a branch, fill out the PR template, and wait for all CI jobs (lint, typecheck, Ubuntu/macOS/Windows tests, compiled binary smoke test, and repo checks) to pass.
- Do not edit `CHANGELOG.md` by hand.

See [Releases](docs/releases.md) for tag-based versioning, generated release notes, local release validation, and the publishing workflow.

## AI-assisted contributions

AI tools are welcome in this repository under the rules in [AI_POLICY.md](AI_POLICY.md).
A human contributor remains accountable for every line submitted, must link a GitHub issue, and should briefly note AI tool usage in the PR description.

## Code of Conduct

Participation in this project is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).
