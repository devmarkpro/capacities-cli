# Proposal

## Why

[Issue #12](https://github.com/devmarkpro/capacities-cli/issues/12) adds automated npm publishing for `@devmarkpro/capacities-cli` so users and AI agents can install the CLI through `npm`, `npx`, `pnpm`, or `bunx` without manually downloading GitHub Release assets or installing Bun separately.

## What Changes

- Distribute `@devmarkpro/capacities-cli` as a self-contained meta package backed by five platform binary packages (`@devmarkpro/capacities-cli-darwin-arm64`, `@devmarkpro/capacities-cli-darwin-x64`, `@devmarkpro/capacities-cli-linux-x64`, `@devmarkpro/capacities-cli-linux-arm64`, and `@devmarkpro/capacities-cli-windows-x64`) pinned via `optionalDependencies`. Each platform package wraps one of the five tested standalone binaries already produced by `.github/workflows/release.yml`.
- Add a plain CommonJS launcher (`bin/capacities.js`) that resolves and executes the matching platform binary while preserving stdout, stderr, and exit/signal semantics. On unsupported platforms or missing optional binaries, it writes the CLI's structured error envelope to stderr and exits 1.
- Stage all six public package directories from a dedicated staging script using the validated release tag version. The repository root `package.json` stays `"private": true` so raw TypeScript source at `0.0.0` can never be published accidentally.
- **BREAKING** Narrow `Tag-driven release identity` to reject SemVer build metadata (`+...`). Because npm strips build metadata on publish, rejecting it keeps one unambiguous version string across GitHub Releases and npm.
- Extend `.github/workflows/release.yml` with a non-publishing npm packaging, `publint`, and three-OS tarball install smoke check on pull requests and dry runs. Add a tag-only `publish-npm` job bound to GitHub Environment `npm` that publishes strictly to `https://registry.npmjs.org/` using npm OIDC Trusted Publishing with provenance and explicit `next` (prerelease) vs `latest` (stable) dist-tag routing.
- Document npm installation, uninstallation, supported platforms and runtimes, and the one-time maintainer bootstrap runbook for the six trusted publishers in `README.md` and `docs/releases.md`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `release`: Narrow release tags to disallow SemVer build metadata, require npm package staging, tarball validation, and cross-OS install smoke tests during release validation, and add OIDC trusted publishing of the six `@devmarkpro/capacities-cli` packages with `next`/`latest` dist-tag routing, idempotent retry safety, and npm installation documentation.

## Impact

Changes affect `.github/workflows/release.yml`, release helper scripts and tests under `scripts/`, a new npm launcher and staging script, `package.json` scripts, `README.md`, `docs/releases.md`, and `openspec/specs/release/spec.md`.
The CLI command pipeline, HTTP client, API schemas, exit-code table, and authentication behavior remain unchanged.

Out of scope: Homebrew or shell installers (tracked separately), OS code signing or notarization, Alpine/musl or Windows ARM64 binary targets, automated npmjs.com Trusted Publisher API provisioning, and cutting the first public release tag.
