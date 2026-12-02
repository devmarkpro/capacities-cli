# Proposal

## Why

[Issue #11](https://github.com/devmarkpro/capacities-cli/issues/11) needs a reproducible way to publish standalone binaries with the correct version and verifiable provenance.
Today the project builds only a local executable reporting `0.0.0`, and has no release workflow.

## What Changes

- Publish GitHub Releases from validated SemVer tags, including prereleases such as `v0.1.0-rc.1`.
- Embed the tag version at compile time and generate release notes and a `CHANGELOG.md` release asset automatically.
- Build and test binaries for macOS ARM64/x64, Linux ARM64/x64, and Windows x64 on native runners before publication.
- Publish SHA-256 checksums and GitHub build-provenance attestations for all five binaries.
- Exercise the build and checksum path on pull requests without publishing a release.
- Evaluate minification and bytecode against binary size, startup time, and the existing fake-server e2e suite.
- Document unsigned downloads and verification steps for macOS and Windows.

## Capabilities

### New Capabilities

- `release`: Versioned, tested standalone downloads, generated release notes, checksums, and provenance.

### Modified Capabilities

None.
The existing discovery contract already requires accurate CLI version information.

## Impact

Changes affect GitHub Actions, release scripts, `src/version.ts`, compiled-binary test expectations, package scripts, and release documentation.
The command pipeline, HTTP client, API schemas, and authentication behavior stay within their existing contracts.

Out of scope: package-manager distribution, automatic updates, SBOM generation, signing credentials, and cutting the first public tag.
The manual checks tracked in #3 remain recommended before the first public release.
