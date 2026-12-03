# Design

## Context

See `proposal.md` for why this change is needed.

`scripts/release-checksums.ts` is repository build and release tooling invoked via `bun run release:checksums <tag> [directory] [--verify]` in `.github/workflows/release.yml` and local developer workflows. It is not a shipped CLI command, so it sits outside the `defineCommand` pipeline and `CapacitiesHttpClient`.

Currently, `process.argv[3]` passes through `resolveReleaseDirectory` to `readdir` (`scripts/release-checksums.ts:25`), `readFile` (`scripts/release-checksums.ts:55`), and `writeFile` (`scripts/release-checksums.ts:57`). Two issues exist:

1. `resolveReleaseDirectory` calls `path.resolve` without `realpathSync`. Since `path.resolve` is lexical only, a symlink inside the workspace pointing outside (for example `dist/release -> /etc`) passes the prefix check and lets those file operations access paths outside the workspace.
2. Sonar's `tssecurity:S8707` taint analyzer flags `path.resolve` and opaque `node:assert/strict` assertions rather than recognizing them as a path-injection sanitizer. Sonar expects canonical path resolution (`realpathSync`) paired with an explicit `if (...) { throw new Error(...); }` boundary check.

## Goals / Non-Goals

Goals:
- Confine `resolveReleaseDirectory` to the canonical workspace directory on macOS, Linux, and Windows.
- Remediate all 3 `tssecurity:S8707` vulnerabilities with canonical validation rather than rule suppressions.
- Preserve the existing `<tag> [directory] [--verify]` CLI signature and `checksumManifest` validation behavior.

Non-Goals:
- No changes to shipped `capacities` commands, `defineCommand`, `CapacitiesHttpClient`, or release workflow YAML.
- No Sonar rule exclusions or `// NOSONAR` comments.

## Decisions

### Two-stage lexical and canonical validation in `resolveReleaseDirectory`

Update `resolveReleaseDirectory(rawDirectory, baseDirectory = process.cwd())` in `scripts/release-checksums.ts` to validate containment in two stages:

1. Compute `const resolvedBase = resolve(baseDirectory);` and `const canonicalBase = realpathSync(resolvedBase);`.
2. Resolve the candidate path lexically: `const candidate = resolve(resolvedBase, rawDirectory ?? "dist/release");`.
3. Compute trailing-separator prefixes `resolvedPrefix` and `safePrefix`, preserving root directories (`/` on POSIX and `C:\` on Windows) via `endsWith(sep)`.
4. Enforce an explicit lexical guard before touching disk on `candidate`: if `candidate !== resolvedBase && !candidate.startsWith(resolvedPrefix) && candidate !== canonicalBase && !candidate.startsWith(safePrefix)`, throw `new Error(\`Refusing release directory outside workspace: ${rawDirectory}\`)`. Checking against both `resolvedBase` and `canonicalBase` prevents false rejections on macOS when callers pass `/var/...` paths that resolve to `/private/var/...`. Blocking lexical escapes before calling `realpathSync` also avoids leaking whether an outside target exists on disk.
5. Canonicalize the target on disk with `const canonicalTarget = realpathSync(candidate);`. If a directory inside the workspace does not exist, `realpathSync` fails with `ENOENT`, which is valid because checksum generation requires the five release binaries to already exist in that directory.
6. Enforce the explicit canonical guard right before returning: `if (canonicalTarget !== canonicalBase && !canonicalTarget.startsWith(safePrefix)) { throw new Error(\`Refusing release directory outside workspace: ${rawDirectory}\`); }`, then `return canonicalTarget;`.

Downstream in `checksumManifest`, `readdir(directory, { withFileTypes: true })` already checks `entries.every((entry) => entry.isFile())`. That rejects symlinked binaries and any pre-existing symlinked `checksums.txt` because `Dirent.isFile()` returns `false` for symbolic links.

### Alternatives considered

- Hardcoding `dist/release` inside `scripts/release-checksums.ts`: rejected because `.github/workflows/release.yml`, `docs/releases.md`, and `scripts/release-checksums.test.ts` pass the target directory argument. Fixing `resolveReleaseDirectory` resolves the root cause without breaking callers.
- Suppressing `tssecurity:S8707` in `sonar-project.properties` or via `// NOSONAR`: rejected because symlink traversal is a genuine path confinement gap in `resolveReleaseDirectory`.

## Security, Redaction, and Cross-Platform Implications

- Security and redaction: `scripts/release-checksums.ts` does not read tokens or credentials. On rejection, the CLI exits nonzero with empty stdout and reports the error on stderr without reading or writing target files.
- macOS: `os.tmpdir()` sits under `/var/folders/...`, which symlinks to `/private/var/folders/...`. Canonicalizing both `baseDirectory` and `candidate` with `realpathSync` keeps prefix comparisons consistent, and tests compare against `realpathSync(directory)`.
- Linux: standard POSIX symlink resolution applies, and `endsWith(sep)` handles `/` safely.
- Windows: `realpathSync` normalizes 8.3 short paths (such as `RUNNER~1`) and drive casing consistently for both base and target. Tests create directory symlinks using `process.platform === "win32" ? "junction" : "dir"` so unprivileged Windows runners pass without Developer Mode or administrator rights.

## Risks / Trade-offs

- Risk: Local `sonar analyze` cannot re-verify `tssecurity:S8707` before opening a PR because server-side Vortex analysis returns HTTP 403 on this SonarQube Cloud plan.
- Mitigation: Follow Sonar's documented `tssecurity:S8707` canonical validation pattern (`realpathSync` with an explicit `if` and `startsWith` using a trailing separator), keep 100% unit test coverage on `resolveReleaseDirectory`, and confirm 0 new issues and 0 remaining `tssecurity:S8707` findings in the PR `SonarQube Cloud` CI job (`SonarQube Scan` plus `scripts/check-sonar-gate.ts --sonar`).

- Risk: The existing unit test at line 50 of `scripts/release-checksums.test.ts` calls `resolveReleaseDirectory(undefined, directory)` without creating `dist/release` on disk, so `realpathSync(candidate)` will fail on that uninitialized fixture.
- Mitigation: Create `join(directory, "dist", "release")` in that test case and add an explicit test verifying that a missing subdirectory inside the workspace fails with `ENOENT`.
