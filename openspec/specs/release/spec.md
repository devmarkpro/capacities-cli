# release Specification

## Purpose

Defines versioned standalone downloads and the evidence users need to verify their integrity and build origin before running the CLI.

## Requirements

### Requirement: Tag-driven release identity
The release process SHALL accept complete SemVer tags prefixed with `v`, including prereleases, and SHALL reject SemVer build metadata (`+...`) so GitHub Releases and npm packages share one exact version identity.
It SHALL reject malformed versions and the placeholder `v0.0.0` before building or publishing.
Prereleases SHALL be marked as prereleases on GitHub and SHALL NOT replace the latest stable release.

#### Scenario: Stable release
- **WHEN** a maintainer pushes `v0.1.0` and all release checks pass
- **THEN** a GitHub Release for that tag contains the verified downloads

#### Scenario: Release candidate
- **WHEN** a maintainer pushes `v0.1.0-rc.1` and all release checks pass
- **THEN** GitHub publishes a prerelease without changing the latest stable release

#### Scenario: Invalid release tag
- **WHEN** release preparation receives `v01.2.3`, `v1.2`, `v0.0.0`, or a tag with build metadata such as `v0.1.0+build.1` or `v0.1.0-rc.1+build.7`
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
Pull requests and manual dry runs SHALL exercise the five-platform build, test, checksum, npm package staging, tarball validation, and cross-OS npm install smoke-test path using a prerelease version.
They SHALL NOT publish GitHub or npm releases or request attestation or npm OIDC credentials.

#### Scenario: Pull request validation
- **WHEN** a pull request changes the release pipeline
- **THEN** all five binaries are built and tested, a checksum manifest is retained as a workflow artifact, and all six npm packages are staged, packed, linted, and install-smoke-tested on Linux, macOS, and Windows
- **AND** no public GitHub release, npm publication, attestation, or npm OIDC token is created

### Requirement: Signing status is disclosed
Download documentation SHALL state that macOS binaries are not Developer ID signed or notarized and Windows binaries are not Authenticode signed.
It SHALL explain checksum and provenance verification and the expected Gatekeeper or SmartScreen warnings without recommending global security bypasses.

#### Scenario: User verifies an unsigned download
- **WHEN** a user follows the release documentation
- **THEN** they can verify the binary's checksum and GitHub provenance and understand the remaining OS signing limitation

### Requirement: Self-contained npm package distribution
The release process SHALL stage `@devmarkpro/capacities-cli` as a public meta package under the `@devmarkpro` scope with exact-pinned `optionalDependencies` for the five public platform binary packages (`darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`, and `windows-x64`) carrying the tested release executables.
The meta package SHALL declare no runtime `dependencies`, preserve the community non-affiliation notice, and keep the repository root `package.json` private.

#### Scenario: Supported platform install and execution
- **WHEN** a user installs the packed `@devmarkpro/capacities-cli` and matching platform tarball on Linux, macOS, or Windows without a separate Bun installation
- **THEN** `capacities --version`, `capacities version`, and `capacities schema` exit 0 with empty stderr and report the exact release version

#### Scenario: Launcher forwards child output and exit status
- **WHEN** the installed `capacities` launcher executes the matching platform binary
- **THEN** it passes standard input, standard output, standard error, exit status, and termination signals through without writing wrapper text to stdout

#### Scenario: Unsupported platform or missing platform binary
- **WHEN** `capacities` runs on an unsupported OS, CPU architecture, or libc, or when the matching optional platform package is missing
- **THEN** stdout stays empty and the launcher exits with code 1
- **AND** stderr contains one structured JSON error line `{"error":{"code":"unsupported_platform",...}}` by default (a launcher-only error code intentionally outside the compiled binary's `capacities schema` catalogue), or human-readable error text when `--pretty` or `--output text` is passed without conflicting JSON flags

#### Scenario: Platform binary fails to execute
- **WHEN** spawning the resolved platform binary fails with `ENOENT` or `EACCES` (such as a glibc binary on a musl Linux host)
- **THEN** stdout stays empty and the launcher exits with code 1 with the same structured error format on stderr naming the platform and pointing to GitHub Releases

### Requirement: Trusted npm registry publishing
Tag-triggered releases SHALL publish the five platform packages first and `@devmarkpro/capacities-cli` last strictly to `https://registry.npmjs.org/` from a dedicated `npm` GitHub Environment using npm OIDC Trusted Publishing with provenance and no static npm tokens.
Publication SHALL wait for successful GitHub Release creation, route prerelease tags to `next` and stable tags to `latest`, and verify tarball integrity before skipping any version that already exists.

#### Scenario: Stable tag npm publication
- **WHEN** a maintainer pushes `v0.1.0` and the GitHub Release succeeds
- **THEN** the five platform packages publish first followed by `@devmarkpro/capacities-cli`, all at version `0.1.0` with `--tag latest`, `--access public`, `--provenance`, and registry `https://registry.npmjs.org/`

#### Scenario: Prerelease tag npm publication
- **WHEN** a maintainer pushes `v0.1.0-rc.1` and the GitHub Release succeeds
- **THEN** all six packages publish at version `0.1.0-rc.1` with `--tag next` without updating `latest` once a stable release exists

#### Scenario: Idempotent retry after partial publication
- **WHEN** npm publication is retried for a tag where some platform packages already exist on `https://registry.npmjs.org/`
- **THEN** any existing package whose published `dist.integrity` matches the staged tarball built from the release binaries is skipped, and the remaining packages publish normally

#### Scenario: Conflicting existing npm version
- **WHEN** an existing published package for the target version on `https://registry.npmjs.org/` has a `dist.integrity` that differs from the staged tarball
- **THEN** publication fails with a nonzero exit code without overwriting or continuing to the meta package

#### Scenario: GitHub Release failure blocks npm publication
- **WHEN** the GitHub Release job fails or is skipped (such as on a pull request or dry run)
- **THEN** the npm publication job does not run

### Requirement: npm installation and bootstrap documentation
`README.md` SHALL provide concise npm install and run commands, a prominent non-affiliation notice, and a link to `docs/releases.md`.
`docs/releases.md` SHALL document npm uninstallation, supported platforms and runtimes, unsigned-binary limitations for npm installs, and the maintainer runbook for bootstrapping all six packages on `registry.npmjs.org` and configuring npm OIDC Trusted Publishing for `release.yml` and the `npm` GitHub Environment.

#### Scenario: User follows npm installation documentation
- **WHEN** a user reads `README.md` and follows its link to `docs/releases.md`
- **THEN** `README.md` provides concise `npm install -g`, `npx`, and `bunx` commands, a prominent community non-affiliation notice, and a link to `docs/releases.md`
- **AND** `docs/releases.md` provides npm uninstallation commands, supported platforms and runtimes, the note that `bun add -g` without Node.js on macOS or Linux is not supported by the Node-shebang launcher, and the remaining unsigned-binary limitations for npm installs

#### Scenario: Maintainer configures npm trusted publishing
- **WHEN** a maintainer reads `docs/releases.md`
- **THEN** they can follow the one-time six-package bootstrap steps, link each package's npmjs.com Trusted Publisher to `release.yml` and the `npm` GitHub Environment, disable static publish tokens, and see the caveat that a package's first-ever prerelease publish also sets `latest` until the first stable release
