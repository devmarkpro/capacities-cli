# Contributing to capacities-cli

Thanks for your interest in contributing.
`capacities-cli` is a community project and is not affiliated with, endorsed by, or maintained by Capacities.

## Prerequisites

- [Bun](https://bun.sh) 1.4.5 (pinned in `package.json` under `packageManager`)
- [OpenSpec CLI](https://github.com/Fission-AI/OpenSpec) for validating specs and changes

## Local setup

```bash
git clone https://github.com/devmarkpro/capacities-cli.git
cd capacities-cli
bun install
bunx lefthook install
```

`.npmrc` and `bunfig.toml` pin the public npm registry (`https://registry.npmjs.org/`).
Do not commit a `bun.lock` that points at another registry; `bun run check:lockfile` enforces this locally and in CI.

## OpenSpec workflow

Every behavioral change starts in `openspec/`.

1. Propose or update a change under `openspec/changes/<change-name>/` with its proposal, spec deltas, design and tasks.
2. Validate the specs before opening a PR:
   ```bash
   openspec validate --all --strict
   ```
3. Implement the tasks on a feature branch (never commit directly to `main`).
4. If you are adding a new CLI command, follow the `add-command` contributor skill in `.claude/skills/add-command/SKILL.md`.
5. Keep API request and response shapes grounded in `@capacities/api` Zod schemas instead of hand-writing API types.
6. Never hit the live Capacities API in automated tests. Add fixtures to `test/fixtures/api.ts` and serve them through `test/e2e/fake-server.ts`.

## Checks to run before opening a PR

```bash
bun run check
bun run test:binary
openspec validate --all --strict
```

Individual commands:

```bash
bun run lint             # Biome lint and format check
bun run format           # Auto-format with Biome
bun run typecheck        # TypeScript strict check
bun run check:lockfile   # Verify bun.lock only uses registry.npmjs.org
bun run test:unit        # Unit tests
bun run test:e2e         # Subprocess end-to-end tests from source
bun run test:binary      # Compile dist/capacities and run end-to-end tests against it
```

Lefthook runs Biome and `tsc --noEmit` automatically before each commit.

## Commit messages and pull requests

- Every pull request must link to a GitHub issue (`Closes #N`, `Fixes #N`, or `Refs #N`).
- Run the read-only `pr-reviewer` agent (`.agents/review-guidelines.md`, available for `.agents/` / Antigravity, `.claude/`, `.cursor/`, `.opencode/`, and `.codex/`) before opening a PR and resolve all blocking and medium findings.
- Use [Conventional Commits](https://www.conventionalcommits.org/) for commits and PR titles (for example `feat(space): add space get command` or `fix(api): parse Retry-After HTTP dates`).
- CI checks PR titles against Conventional Commits because pull requests are squash-merged.
- Open pull requests from a branch, fill out the PR template, and wait for all CI jobs (lint, typecheck, Ubuntu/macOS/Windows tests, compiled binary smoke test and repo checks) to pass.
- Do not edit `CHANGELOG.md` by hand.

## Code of Conduct

Participation in this project is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).
