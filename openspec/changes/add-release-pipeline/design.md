# Design

## Context

See `proposal.md` for the motivation and issue scope.
`src/version.ts` currently imports `package.json` version `0.0.0`.
The existing e2e runner can execute compiled binaries with API and keychain isolation, but discovery assertions assume the source version.
CI already pins Bun 1.4.5 and actions by SHA.
There is no repository `CHANGELOG.md` or release automation.

## Goals / Non-Goals

**Goals:** Test the exact downloadable bytes, derive release identity once, and grant publishing credentials only after validation.

**Non-Goals:** Automatic version selection, a release bot, archive packaging, or changes to command and HTTP handling.
There is no departure from `defineCommand` or `CapacitiesHttpClient`.

## Decisions

### Version and changelog flow

Use maintainer-created tags as the release source of truth, with full SemVer such as `v0.1.0` or `v0.1.0-rc.1`.
Validate tags before deriving filenames or workflow outputs.
Reject `v0.0.0`; leave the private source package version as a development fallback.
Generate release notes through GitHub's release-notes API and save the same text as the release asset `CHANGELOG.md`.
There is no manually maintained changelog in Git, and the workflow never commits to `main`.
Conventional PR titles make GitHub's generated history readable.
Release-please was considered, but tag-driven releases avoid a bot credential and a second version authority for this binary-only project.

Inject a dedicated compile-time version constant using Bun's define support.
Source execution falls back to `package.json`; compiled releases do not read runtime version variables.
The same constant feeds the existing version commands, schema, and HTTP user agent.
Tests receive the expected release version through a test-only environment variable, preserving exact assertions.

### Native build and smoke tests

Build raw binaries named `capacities-<tag>-<target>` (`.exe` on Windows).
Use `macos-15`, `macos-15-intel`, `ubuntu-24.04`, `ubuntu-24.04-arm`, and `windows-2025` for the five target/architecture pairs.
Use explicit Bun compile targets, with baseline x64 variants where supported for broader CPU compatibility.
Native runners let every platform run the full existing fake-server e2e suite instead of treating cross-compilation as execution evidence.
Smoke tests also assert `--version`, JSON `version`, and deterministic `schema` from an isolated directory with no token or usable API endpoint.
Raw binaries keep packaging and verification portable; installation documentation includes executable permissions and renaming.

### Optimization evaluation

Compare the default compile, explicit `--minify`, and `--minify --bytecode` builds on the same host with Bun 1.4.5.
Record file sizes and median startup timings for `--version` and `schema` after warm-up, and run the full e2e suite for each candidate.
Use explicit minification initially; enable bytecode only if the measurements show a worthwhile startup benefit without a material size penalty or parity failure.
Evaluation on macOS ARM64 with Bun 1.4.5, 2026-12-02, used 21 measured subprocess launches per command after three warm-ups:

- Default compile: 89,589,378 bytes; median `--version` 33.47 ms and `schema` 36.31 ms; all 37 e2e tests passed.
- `--minify`: 89,391,234 bytes; median `--version` 32.08 ms and `schema` 36.42 ms; all 37 e2e tests passed.
- `--minify --bytecode`: compilation failed at `src/bin.ts:17` because bytecode's CommonJS output cannot represent the entrypoint's top-level await.

Select `--minify`, which reduced size by 198,144 bytes with comparable startup time and full e2e parity.
Do not enable bytecode or refactor the entrypoint solely to accommodate it.
These local timings are indicative, not a cross-platform performance guarantee.

### Validation, integrity, and publication

The workflow runs for `v*.*.*` tag pushes, pull requests, and manual dry runs.
Pull requests and dispatch use a fixed release-candidate version and exercise all five native jobs without publication or attestation privileges.
A validation job runs `bun run check` before builds.
Each build uploads only its successfully tested binary.
A collection job requires exactly the five non-empty regular files, generates filename-sorted SHA-256 entries, and uploads the complete set with `checksums.txt`.
An attestation job consumes that set and signs the subjects from the checksum manifest using GitHub OIDC.
A separate publication job downloads the same set, verifies checksums, generates notes, and creates a draft release with all assets before making it public.
An existing release is an error rather than permission to replace assets; a failed draft needs maintainer inspection before retry.
Publication first lists every release, including drafts, and aborts if that lookup fails or the tag already exists.
Prereleases explicitly use `--prerelease` and never become the latest stable release.

Workflow-level permissions are empty.
Build and collection jobs get `contents: read`; attestation alone gets `id-token: write` and `attestations: write`; publication alone gets `contents: write`.
All jobs have timeouts, every checkout disables persisted credentials, and external actions use full commit SHAs.
Tag values enter shell steps through environment variables, never direct expression interpolation in shell code.
Release concurrency does not cancel an in-progress publication.
No Capacities credentials or signing keys are needed, and all API tests use the fake server.
The npm registry pins remain unchanged.

### OS code signing

Defer Apple Developer ID signing/notarization and Windows Authenticode signing because this project has no configured signing identity or credential contract.
Bun's ad-hoc Mach-O signing, if present, is not a verified publisher identity.
Document Gatekeeper and SmartScreen warnings, SHA-256 verification, and `gh attestation verify` before execution.
Do not recommend disabling platform protections globally.
Adding signing later requires signing before smoke tests, checksums, and attestation so all evidence refers to the final downloadable bytes.

## Risks / Trade-offs

- Native runner availability can delay a release. Keep the complete-set gate and fail rather than publishing partial downloads.
- Unsigned binaries can trigger OS warnings. State this in installation and release documentation and provide integrity and provenance verification.
- A publish failure can leave a draft. Document inspection and explicit draft cleanup before retrying; never clobber published assets.
- Provenance verifies workflow origin, not safety or OS publisher trust. Keep those claims distinct in user documentation.

## Migration Plan

Validate through the PR's dry-run matrix, merge, then archive this change in the usual follow-up PR.
Before the first public tag, complete the recommended manual checks in #3.
Maintainers select a new SemVer tag on reviewed `main` and push it explicitly.
Do not move published tags; fix a bad release with a new version.
Reverting the workflow stops future automation without altering existing releases.

## Sources

- [GitHub-hosted runner labels](https://docs.github.com/en/actions/reference/runners/github-hosted-runners), checked 2026-12-02.
- [Attest build provenance action](https://github.com/actions/attest-build-provenance/tree/4d101475d8b20a2381f78447822ac1eab6504dd8), including `subject-checksums`.
- Local `bun build --help` for the pinned Bun version; executable documentation URLs returned 404 during research.
