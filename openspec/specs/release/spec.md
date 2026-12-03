# release Specification

## Purpose

Defines versioned standalone downloads and the evidence users need to verify their integrity and build origin before running the CLI.

## Requirements

### Requirement: Tag-driven release identity
The release process SHALL accept complete SemVer tags prefixed with `v`, including prereleases and build metadata.
It SHALL reject malformed versions and the placeholder `v0.0.0` before building or publishing.
Prereleases SHALL be marked as prereleases on GitHub and SHALL NOT replace the latest stable release.

#### Scenario: Stable release
- **WHEN** a maintainer pushes `v0.1.0` and all release checks pass
- **THEN** a GitHub Release for that tag contains the verified downloads

#### Scenario: Release candidate
- **WHEN** a maintainer pushes `v0.1.0-rc.1` and all release checks pass
- **THEN** GitHub publishes a prerelease without changing the latest stable release

#### Scenario: Invalid release tag
- **WHEN** release preparation receives `v01.2.3`, `v1.2`, or `v0.0.0`
- **THEN** it exits nonzero with a diagnostic and produces no release

### Requirement: Embedded release version
Each release binary SHALL report the tag version without its leading `v` through `--version`, `version`, and `schema`.
These commands SHALL work offline and retain their existing stdout, stderr, and exit-code contracts.
The embedded version SHALL NOT depend on runtime environment variables or adjacent package files.

#### Scenario: Offline release candidate discovery
- **WHEN** the `v0.1.0-rc.1` binary runs `--version`, `version`, or `schema` without credentials
- **THEN** each command succeeds with exit code 0 and empty stderr
- **AND** plain version output is `0.1.0-rc.1` followed by a newline and both JSON results report that version

#### Scenario: Runtime version override is ignored
- **WHEN** a release binary runs beside an unrelated `package.json` with release-related environment variables set
- **THEN** its reported version still matches its release tag

### Requirement: Complete tested platform set
Every release SHALL provide standalone binaries for `darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`, and `windows-x64`.
Every binary SHALL pass offline version and schema smoke tests and the fake-server subprocess e2e suite on its native platform before publication.
A failed check or missing binary SHALL prevent publication of the whole release.

#### Scenario: All platforms pass
- **WHEN** all five native build and test jobs succeed
- **THEN** the release contains one versioned binary per target, with an `.exe` suffix for Windows

#### Scenario: One platform fails
- **WHEN** any platform build, smoke test, or e2e test fails
- **THEN** no release is published

### Requirement: Checksums and build provenance
Every published binary SHALL have a SHA-256 entry in `checksums.txt` and a GitHub build-provenance attestation.
Checksum generation SHALL fail on missing, empty, or unexpected binary files.
Checksum generation SHALL confine the release directory to the working directory after resolving symbolic links. When it resolves outside, generation SHALL exit nonzero without reading or writing outside.
Publication SHALL wait for successful attestation and SHALL NOT overwrite an existing release.

#### Scenario: Complete checksum manifest
- **WHEN** checksums are generated for a complete binary set
- **THEN** `checksums.txt` contains five filename-sorted SHA-256 entries matching those bytes

#### Scenario: Incomplete or contaminated binary set
- **WHEN** a binary is missing or empty, or an unexpected file is in the binary directory
- **THEN** checksum generation fails with a nonzero exit code

#### Scenario: Release directory outside workspace
- **WHEN** checksum generation receives a relative traversal (`../outside`), partial-prefix sibling path, or absolute path outside the working directory
- **THEN** it fails with a nonzero exit code and an error diagnostic without reading or writing files outside the workspace

#### Scenario: Symlinked release directory escapes workspace
- **WHEN** checksum generation receives a path inside the working directory whose canonical target resolves through a symbolic link outside the working directory
- **THEN** it fails with a nonzero exit code and an error diagnostic without reading or writing files outside the workspace

#### Scenario: Attestation fails
- **WHEN** build-provenance attestation fails
- **THEN** the publication step does not run

#### Scenario: Previously published tag
- **WHEN** publication is retried for a tag with an existing release
- **THEN** it fails without replacing existing assets

#### Scenario: Existing draft or unavailable release lookup
- **WHEN** the tag already has a draft release or the release lookup fails
- **THEN** publication fails before creating or editing a release

### Requirement: Automated release history
Release notes and the release's `CHANGELOG.md` asset SHALL be generated from GitHub's release-notes API.
Maintainers SHALL NOT hand-edit `CHANGELOG.md`.

#### Scenario: Release history is generated
- **WHEN** a release is published
- **THEN** its notes and `CHANGELOG.md` asset contain the generated changes for that tag

### Requirement: Non-publishing validation
Pull requests and manual dry runs SHALL exercise the five-platform build, test, and checksum path using a prerelease version.
They SHALL NOT publish releases or request attestation credentials.

#### Scenario: Pull request validation
- **WHEN** a pull request changes the release pipeline
- **THEN** all five binaries are built and tested and a checksum manifest is retained as a workflow artifact
- **AND** no public release or attestation is created

### Requirement: Signing status is disclosed
Download documentation SHALL state that macOS binaries are not Developer ID signed or notarized and Windows binaries are not Authenticode signed.
It SHALL explain checksum and provenance verification and the expected Gatekeeper or SmartScreen warnings without recommending global security bypasses.

#### Scenario: User verifies an unsigned download
- **WHEN** a user follows the release documentation
- **THEN** they can verify the binary's checksum and GitHub provenance and understand the remaining OS signing limitation
