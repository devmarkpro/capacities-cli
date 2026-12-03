# Tasks

## 1. Canonical path confinement in release checksums

- [x] 1.1 Update `resolveReleaseDirectory` in `scripts/release-checksums.ts` to use `realpathSync` from `node:fs` with two-stage lexical and canonical containment checks and explicit `if (...) { throw new Error(...); }` guards, keeping the existing CLI interface (`<tag> [directory] [--verify]`); verify `bun run typecheck` and `bun run lint` pass.

## 2. Cross-platform unit and subprocess tests

- [x] 2.1 Update and expand `scripts/release-checksums.test.ts` unit tests for `resolveReleaseDirectory` (default existing `dist/release`, `.`, non-existent relative traversal `../outside`, existing outside directory, partial-prefix sibling directory, absolute outside path, symlink or junction escaping workspace using `"junction"` on Windows and `"dir"` on POSIX, symlink staying inside workspace, and non-existent subdirectory inside workspace `ENOENT`), comparing against `realpathSync(directory)` for macOS and Windows portability; verify `bun test scripts/release-checksums.test.ts` passes.
- [x] 2.2 Expand the subprocess CLI test in `scripts/release-checksums.test.ts` to assert nonzero exit code, empty stdout, and stderr diagnostic for both relative traversal (`../outside`) and a symlink or junction inside the workspace pointing outside, without reading or writing files outside the workspace; verify `bun test scripts/release-checksums.test.ts` passes.

## 3. Verification and review

- [x] 3.1 Run `bun run check`, `bun run test:coverage`, `bun run check:coverage`, and `bun run test:binary`; confirm at least 90% line coverage and zero lint, type, spec, or test failures.
- [x] 3.2 Run the read-only `pr-reviewer` subagent in fresh context against Issue `#29` and the branch diff; resolve all blocking and medium findings.
- [ ] 3.3 Open a Conventional Commits PR (`fix(release): ...`) linking `Closes #29` with the PR template and AI disclosure, and verify all CI jobs pass including `SonarQube Cloud` (`new_violations=0`, `new_coverage>=90%`, and 0 open `tssecurity:S8707` vulnerabilities).

## Workflow follow-up

- Keep `openspec/changes/fix-release-checksums-path-traversal/` active in the PR and archive it (`openspec-archive-change`) only after merge to `main`.
