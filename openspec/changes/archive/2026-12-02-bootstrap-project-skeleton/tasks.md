# Tasks

## 1. Toolchain and project setup

- [x] 1.1 Upgrade the local Bun to the latest 1.4.x release and verify `bun --version` matches the version pinned in `packageManager`.
- [x] 1.2 Create `package.json` with the name `@devmarkpro/capacities-cli`, the `capacities` bin, `"private": true`, the pinned `packageManager`, the non-affiliation notice in `description`, and scripts for `dev`, `lint`, `format`, `typecheck`, `test`, `test:e2e`, `build` and `check`; verify `bun run check` runs.
- [x] 1.3 Add `@capacities/api`, `zod` and `commander` as dependencies and TypeScript 7, Biome 2 and Lefthook as development dependencies; verify `bun install` succeeds and `bun.lock` only references `registry.npmjs.org`.
- [x] 1.4 Add `tsconfig.json` with `strict`, `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`, and `biome.json`; verify `bun run typecheck` and `bun run lint` pass on a placeholder `src/bin.ts`.
- [x] 1.5 Replace the generic Node `.gitignore` with one for this project and add `.editorconfig` and `.gitattributes`; verify `git status` shows no build output after `bun run build`.
- [x] 1.6 Add `scripts/check-lockfile-registry.ts` with a unit test; verify it passes on the real `bun.lock` and fails on a fixture that references another registry.
- [x] 1.7 Add `lefthook.yml` running Biome and the typecheck on pre-commit; verify `bunx lefthook run pre-commit` passes.

## 2. AI-ready repository layout

- [x] 2.1 Make `.claude/skills` the real skills folder and `.agents/skills` a relative symlink to it; verify `readlink .agents/skills` prints `../.claude/skills` and `openspec update --force` keeps the layout.
- [x] 2.2 Add the project `context` to `openspec/config.yaml` with the constraints agents cannot infer from the code; verify `openspec instructions proposal --change bootstrap-project-skeleton --json` returns it.
- [x] 2.3 Write `AGENTS.md` (stack, commands, layout, OpenSpec workflow, the agent contract rules) and `CLAUDE.md` containing `@AGENTS.md`; verify every command listed in `AGENTS.md` runs.

## 3. Agent layer: errors, context and output

- [x] 3.1 Implement `CliError`, the exit code table and the error code catalogue in `src/core`; verify unit tests cover every exit code in the `cli-errors` spec.
- [x] 3.2 Implement the invocation context (output mode with `json` as the default, `--pretty` and `--output`, color from TTY detection, `NO_COLOR` and `TERM=dumb`, timeout); verify unit tests cover each scenario of "Output mode selection" and "Terminal behavior and color".
- [x] 3.3 Implement the JSON, NDJSON and text renderers for results, warnings and errors; verify unit tests show data only on stdout, the error envelope as the last stderr line, and no ANSI codes on non-terminal streams.
- [x] 3.4 Implement `--fields` selection, including paths through arrays and the unknown-field usage error; verify unit tests cover the "Field selection" scenarios.
- [x] 3.5 Implement a redaction helper for tokens and apply it to every error and debug path; verify a unit test that no rendered output contains a token beyond its `cap-api-` prefix.

## 4. Agent layer: input, commands and discovery

- [x] 4.1 Implement `--data` parsing for inline JSON, `@file` and `-`, with conflict detection against convenience flags; verify unit tests cover each "Raw JSON request bodies" and conflict scenario.
- [x] 4.2 Implement Zod input validation that produces `invalid_input` with `details.issues`, and identifier hardening; verify unit tests cover malformed JSON, enum messages, path traversal and hidden control characters.
- [x] 4.3 Implement the confirmation helper (`--yes`, `confirmation_required` with `nextSteps`) and the dry-run result shape; verify unit tests with a fixture destructive command.
- [x] 4.4 Implement the command declaration and registry, and wire them into commander with `exitOverride`, `configureOutput`, unknown-command suggestions and the help format (summary, description, examples, effect, environment variables, root notice); verify unit tests for help output and unknown commands.
- [x] 4.5 Add a registry test that fails if any command lacks a summary, a description, an example, an effect or input and output schemas; verify it fails for a fixture command missing an example.
- [x] 4.6 Implement the schema manifest builder with `z.toJSONSchema`, commands sorted by name, the exit code table and the error codes; verify a unit test that two builds produce identical bytes.

## 5. API client and end-to-end harness

- [x] 5.1 Implement the HTTP client with `AbortSignal.timeout`, the `User-Agent` and `X-Capacities-Api-Version` headers, and the HTTPS guard for `CAPACITIES_API_URL`; verify unit tests against a `Bun.serve` fake for timeout, network error and the HTTPS guard.
- [x] 5.2 Implement API error mapping on top of `CapacitiesApiError.fromResponse` and `RateLimit` header parsing; verify unit tests cover every row of the mapping table and the 429 scenario, including that the request is sent once.
- [x] 5.3 Implement the route table for `GET /space` and `GET /space/structures` with SDK schemas, response validation and the `response_schema_mismatch` warning; verify unit tests for a valid response and for a response with an unexpected field.
- [x] 5.4 Build the end-to-end harness: a fake Capacities server serving fixtures from the documented examples, and a helper that runs the CLI as a subprocess, either from source or as a compiled binary, and captures stdout, stderr and the exit code; verify a smoke test of `capacities --help` passes in both modes.

## 6. Authentication

- [x] 6.1 Implement token resolution with the `TokenStore` interface, an in-memory store, and a `Bun.secrets` store that reports when no keychain is available; verify unit tests for precedence, the keychain fallback and `auth_required`.
- [x] 6.2 Implement `auth login`, `auth logout` and `auth status`; verify end-to-end tests cover every scenario in the `authentication` spec using the in-memory store.
- [x] 6.3 Reject a `--token` option with a usage error and a hint; verify an end-to-end test.
- [x] 6.4 Run `auth login`, `auth status` and `auth logout` manually against the real keychain on macOS; record the result in the PR description. (Deferred to follow-up Issue #3.)

## 7. Commands

- [x] 7.1 Implement `space get` and `space structures` with text renderers; verify end-to-end tests cover every scenario in the `space` spec against the fake server.
- [x] 7.2 Implement `schema` and `schema <command...>`; verify end-to-end tests for the full manifest, one command, an unknown path, offline use and deterministic output.
- [x] 7.3 Implement `version` and `--version`; verify end-to-end tests for plain semver, the JSON fields and the notice in text mode.
- [x] 7.4 Add the `add-command` contributor skill under `.claude/skills/add-command/SKILL.md`, following the Agent Skills specification; verify its frontmatter is valid and its steps match how `space get` is built.
- [x] 7.5 Run `space get` and `space structures` against the live API with a real token; record the result in the PR description. (Deferred to follow-up Issue #3.)

## 8. Documentation and community files

- [x] 8.1 Write `README.md` with the non-affiliation notice near the top, what the CLI does, installing from source, authentication, a quickstart, agent usage (output modes, exit codes, `schema`) and a link to the specs; verify every command in it runs as written.
- [x] 8.2 Write `CONTRIBUTING.md` covering setup, the OpenSpec workflow for every change, Conventional Commits, the checks to run and the PR process; verify the documented commands run.
- [x] 8.3 Add `SECURITY.md`, `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), issue templates for bugs and features, and a PR template; verify GitHub renders them on the branch. (Verified: GitHub community profile at 100%.)

## 9. Continuous integration

- [x] 9.1 Add `.github/workflows/ci.yml` with the `lint`, `typecheck`, `test` (Ubuntu, macOS, Windows), `binary` and `repo-checks` jobs, least-privilege permissions and SHA-pinned actions; verify every job passes on the PR.
- [x] 9.2 Add `.github/workflows/pr-title.yml` for the Conventional Commits check; verify it passes for the PR title. (Verified on archive PR for Issue #4.)
- [x] 9.3 Add `.github/dependabot.yml` for npm and GitHub Actions; verify GitHub shows it as valid in the repository's dependency settings. (Verified: Dependabot alerts & security updates enabled on GitHub.)

## 10. Integration checks

- [x] 10.1 Run `bun run check`, `openspec validate --all --strict` and the end-to-end suite against a compiled binary locally; verify all pass with no warnings.

## Workflow follow-up

- Open the pull request from `chore/bootstrap-project-skeleton` once Mark has reviewed the artifacts.
- Archive the change with `openspec archive bootstrap-project-skeleton` after the PR is merged.
