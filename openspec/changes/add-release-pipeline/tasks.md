# Tasks

## 1. Release identity and build tooling

- [x] 1.1 Implement validated release tags, target filenames, and compile-time version injection; verify stable, prerelease, metadata, malformed, and placeholder cases with unit tests.
- [x] 1.2 Add native release smoke tests and test-only expected-version plumbing; verify exact stdout, stderr, exit codes, runtime override resistance, and full fake-server e2e parity on the local release binary.
- [x] 1.3 Measure default, minified, and bytecode builds for size, startup time, and e2e parity; record measurements and the selected flags in `design.md`.
- [x] 1.4 Document local build and smoke commands and verify they work as written.

## 2. Integrity and release workflow

- [x] 2.1 Implement deterministic SHA-256 generation for exactly five non-empty binaries; verify missing, empty, unexpected, and tampered-file cases in tests and local script runs.
- [x] 2.2 Add the native five-platform workflow, PR/manual dry runs, and whole-release gates; verify matrix coverage and security policy with workflow tests and static validation.
- [x] 2.3 Add isolated provenance and publication jobs, generated notes/`CHANGELOG.md`, prerelease handling, and no-overwrite behavior; verify dependencies, permission boundaries, and publication arguments in tests.
- [x] 2.4 Document tag creation, verification, OS signing limitations, and failed-draft recovery in release documentation; check commands against the implemented workflow.

## 3. Integration and review

- [x] 3.1 Run `bun run check` and `bun run test:binary`; verify local release build, smoke, and checksum scripts and record their results.
- [x] 3.2 Run the read-only `pr-reviewer` in fresh context against issue #11 and the branch diff; resolve all blocking and medium findings.
- [x] 3.3 Open the Conventional Commits PR with `Closes #11`, the full template and accurate AI disclosure; wait for all CI checks, including the five-target dry run, to pass.

## Workflow follow-up

- Keep this change active in the PR and archive it only after merge to `main`.
- Complete the recommended manual checks from #3 before creating the first public release tag.

## Verification evidence

- Initial `bun run check`: 223 tests passed, with lint, types, registry, and strict OpenSpec checks passing.
- `bun run test:binary`: 37 compiled-binary e2e tests passed.
- Local `v0.1.0-rc.1` ARM64 macOS release build and smoke: offline checks and 37 e2e tests passed.
- Checksum CLI tests generated and verified a complete five-file fixture, then rejected tampering; missing, empty, and unexpected files were also rejected.
- Actionlint 1.7.12 passed, including ShellCheck.
- The workflow's publication shell was executed with a fake `gh` boundary for stable, prerelease, existing-release, notes-failure, and create-failure scenarios; all five assertions passed without GitHub writes.
- Review identified a fail-open release lookup; a committed regression test reproduced it, and publication now requires a successful paginated listing before any write.
- After the review fix, `bun run check` passed 230 tests, `bun run test:binary` passed 37 e2e tests, and Actionlint passed.
- `pr-reviewer` approved `47f43ae` with no remaining findings after independently rerunning `bun run check`.
- [PR #17](https://github.com/devmarkpro/capacities-cli/pull/17) targets `main` and remains a draft for human review.
- All 17 applicable checks passed on `087e9fe`, including the [five-platform release dry run and checksum artifact](https://github.com/devmarkpro/capacities-cli/actions/runs/46911800561).
- Provenance and publication jobs were skipped as required for a pull request; no public release was created.
- Local cross-compilation could not download Bun's Intel macOS runtime (`ConnectionClosed`); native execution for all five platforms is checked by PR CI.
- Bytecode compilation was evaluated and rejected as documented in `design.md`.
