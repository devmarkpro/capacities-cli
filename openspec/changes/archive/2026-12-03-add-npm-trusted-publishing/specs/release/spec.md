# Spec Delta

## MODIFIED Requirements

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

### Requirement: Non-publishing validation
Pull requests and manual dry runs SHALL exercise the five-platform build, test, checksum, npm package staging, tarball validation, and cross-OS npm install smoke-test path using a prerelease version.
They SHALL NOT publish GitHub or npm releases or request attestation or npm OIDC credentials.

#### Scenario: Pull request validation
- **WHEN** a pull request changes the release pipeline
- **THEN** all five binaries are built and tested, a checksum manifest is retained as a workflow artifact, and all six npm packages are staged, packed, linted, and install-smoke-tested on Linux, macOS, and Windows
- **AND** no public GitHub release, npm publication, attestation, or npm OIDC token is created

## ADDED Requirements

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
User documentation SHALL explain npm installation, uninstallation, supported platforms and runtimes, and the remaining unsigned-binary limitations for npm installs.
Release documentation SHALL provide a maintainer runbook for bootstrapping all six packages on `registry.npmjs.org` and configuring npm OIDC Trusted Publishing for `release.yml` and the `npm` GitHub Environment.

#### Scenario: User follows npm installation documentation
- **WHEN** a user reads `README.md`
- **THEN** they find installation commands (`npm install -g`, `npx`, `bunx`), uninstallation commands, supported platforms and runtimes, and the note that `bun add -g` without Node.js on macOS or Linux is not supported by the Node-shebang launcher

#### Scenario: Maintainer configures npm trusted publishing
- **WHEN** a maintainer reads `docs/releases.md`
- **THEN** they can follow the one-time six-package bootstrap steps, link each package's npmjs.com Trusted Publisher to `release.yml` and the `npm` GitHub Environment, disable static publish tokens, and see the caveat that a package's first-ever prerelease publish also sets `latest` until the first stable release
