# Proposal

## Why

[Issue #29](https://github.com/devmarkpro/capacities-cli/issues/29) tracks the 3 open `tssecurity:S8707` (`HIGH` security) vulnerabilities reported by SonarQube Cloud on `main` in `scripts/release-checksums.ts` (lines 25, 55, and 57). Today `resolveReleaseDirectory` checks containment with lexical `path.resolve` and `assert(...)`, which lets a symlink inside the workspace resolve outside it and does not satisfy Sonar's canonical path validation (`realpathSync` with an explicit `if (...) throw`).

## What Changes

- Harden `resolveReleaseDirectory` in `scripts/release-checksums.ts` to validate lexical workspace containment before touching disk, canonicalize the existing target directory with `realpathSync`, and enforce canonical containment with an explicit `if (...) { throw new Error(...); }` guard.
- Keep the documented CLI contract (`bun run release:checksums <tag> [directory] [--verify]`) intact while requiring the release directory to exist on disk before hashing.
- Extend `openspec/specs/release/spec.md` with workspace confinement and symlink-escape scenarios for checksum generation.
- Expand unit and subprocess CLI tests in `scripts/release-checksums.test.ts` for symlink escapes, partial-prefix sibling paths, existing and non-existent outside paths, and cross-platform canonical paths.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `release`: Adds canonical workspace confinement and symlink-escape rejection to checksum generation.

## Impact

Changes are limited to `scripts/release-checksums.ts`, `scripts/release-checksums.test.ts`, and this active OpenSpec change. The shipped CLI command pipeline, HTTP transport, SDK schemas, and release workflow files stay unchanged.

Out of scope: shipped CLI commands and agent-contract specs (`cli-output`, `cli-errors`, `cli-input`, `cli-discovery`), Sonar rule suppressions (`NOSONAR` or `sonar.issue.ignore`), unrelated findings on PR #27's branch, commits to `main`, and archiving this OpenSpec change before merge.
