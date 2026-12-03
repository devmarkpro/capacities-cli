# Design

## Context

See `proposal.md` for motivation and scope.
`.github/workflows/release.yml` already compiles, smoke-tests, checksums, attests, and publishes standalone Bun executables for five targets (`darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`, and `windows-x64`) on GitHub Releases.
The repository root `package.json` currently uses `"name": "@devmarkpro/capacities-cli"`, `"version": "0.0.0"`, `"private": true`, `"bin": { "capacities": "./src/bin.ts" }`, runtime dependencies (`@capacities/api`, `commander`, `zod`), and `"engines": { "bun": ">=1.4.5" }`.
At runtime, `src/auth/token-store.ts` relies on `Bun.secrets` for OS keychain storage, while `src/commands/version/index.ts` and `src/commands/doctor/index.ts` read `Bun.version`.
`scripts/release.ts` currently allows SemVer build metadata (`+...`) in release tags.

## Goals / Non-Goals

Goals:
- Let end users install and run `capacities` via `npm`, `npx`, `pnpm`, or `bunx` with zero Bun installation required.
- Reuse the exact five native binaries already tested and checksummed by the release workflow.
- Validate all six tarballs and run a real local tarball install smoke test on Linux, macOS, and Windows on every pull request and dry run.
- Publish strictly to `https://registry.npmjs.org/` via npm OIDC Trusted Publishing with provenance and no static npm tokens.

Non-Goals:
- Changes to the CLI command pipeline (`defineCommand`), HTTP client (`CapacitiesHttpClient`), API schemas, authentication flow, or exit-code table.
- Replacing `Bun.secrets` with a Node native keychain addon.
- Homebrew taps, shell installers, OS code signing, or Alpine/musl and Windows ARM64 binary targets.

## Decisions

### Package distribution format: platform binary packages via `optionalDependencies`

Distribute six public packages under `@devmarkpro` (never `@capacities`):
- Meta package: `@devmarkpro/capacities-cli`
- Platform packages:
  - `@devmarkpro/capacities-cli-darwin-arm64` (`os: ["darwin"]`, `cpu: ["arm64"]`)
  - `@devmarkpro/capacities-cli-darwin-x64` (`os: ["darwin"]`, `cpu: ["x64"]`)
  - `@devmarkpro/capacities-cli-linux-x64` (`os: ["linux"]`, `cpu: ["x64"]`, `libc: ["glibc"]`)
  - `@devmarkpro/capacities-cli-linux-arm64` (`os: ["linux"]`, `cpu: ["arm64"]`, `libc: ["glibc"]`)
  - `@devmarkpro/capacities-cli-windows-x64` (`os: ["win32"]`, `cpu: ["x64"]`)

Each platform package ships only `bin/capacities` (or `bin/capacities.exe` on Windows), copied byte-for-byte from the verified release binary with mode `0755` on Unix.
Platform packages omit `bin` and `scripts`, and carry `license`, `repository` (exact match `git+https://github.com/devmarkpro/capacities-cli.git` for npm provenance verification), the community non-affiliation description, and `publishConfig: { "access": "public", "registry": "https://registry.npmjs.org/" }`.
Darwin binaries are never modified or stripped after `bun build --compile` so Bun's ad-hoc Mach-O signature required on Apple Silicon stays intact.

The meta package declares `"bin": { "capacities": "bin/capacities.js" }`, `"files": ["bin/capacities.js", "README.md", "LICENSE"]`, `"engines": { "node": ">=18" }`, no runtime `"dependencies"`, and `"optionalDependencies"` pinned to the exact release version (no caret or tilde range) for all five platform packages.
Because each compiled binary embeds Bun and all dependencies, users only download the single platform package matching their machine and never install `@capacities/api`, `commander`, `zod`, or Bun separately.

Alternatives considered:
- Single Bun-targeted JS bundle: tiny (<1 MB) and only one npm package, but forces every end user to install Bun `>=1.4.5` because of `Bun.secrets` and `Bun.version`. Rejected because the CLI should be self-contained.
- Node-compatible JS bundle: impossible without replacing `Bun.secrets` with a native keychain addon (`keytar` is archived and alternatives still ship native prebuilds). Rejected.

### Keep root `package.json` private and stage publishable packages

Keep `"private": true` in the repository root `package.json` and generate the six publishable package directories into `dist/npm/` using `scripts/stage-npm.ts`.
Issue #12 originally suggested removing `"private": true` as part of this release change.
Keeping root `package.json` private is safer because the root manifest points `"bin"` at TypeScript (`./src/bin.ts`), lists source dependencies, targets `engines.bun`, and stays at `"version": "0.0.0"`.
An accidental `npm publish` from the repository root would publish broken TypeScript source at `0.0.0` and permanently burn that version.
Staging from `scripts/stage-npm.ts` reads shared metadata (author, license, repository, bugs, homepage, keywords, and the community non-affiliation description) from root `package.json`, injects the validated release version, writes public `package.json` files without `"private"`, and verifies the staged tree before packing.

### Node and Bun-agnostic CommonJS launcher

Place the launcher source at `npm/bin/capacities.js` (copied into the staged meta package at `bin/capacities.js`) as a plain CommonJS script starting with `#!/usr/bin/env node` and zero third-party dependencies.
The launcher:
1. Maps `process.platform` and `process.arch` to one of the five supported package names and binary filenames (`bin/capacities.exe` on `win32`, `bin/capacities` otherwise).
2. Resolves the installed platform package via `require.resolve("<pkg>/package.json")` rather than assuming a hoisted `node_modules` layout, so it works across npm, pnpm, yarn, and bun, and verifies that the resolved platform package version matches the meta package's own `package.json` version (emitting `unsupported_platform` with `errorCode: "VERSION_MISMATCH"` on mismatch instead of running an unrelated version).
3. Spawns the binary asynchronously with `spawn(binPath, process.argv.slice(2), { stdio: "inherit", windowsHide: true })`, forwards `SIGTERM` and `SIGHUP` to the child so it is never left orphaned, ignores `SIGINT` in the parent while the child runs (preventing a Ctrl+C double-exit race on Windows where both processes share a console), and removes all signal listeners when the child exits or fails to spawn.
4. Forwards `code` directly, or re-raises `signal` via `process.kill(process.pid, signal)` after cleaning up listeners so shell exit codes match the underlying binary.
5. On unsupported OS/arch, missing optional platform package (`--no-optional` / `--omit=optional`), version mismatch, or spawn `ENOENT`/`EACCES` (such as a glibc binary on Alpine musl where a package manager ignored `"libc"`), writes nothing to stdout, emits a structured error on stderr, and exits `1`.

Error formatting mirrors the `cli-errors` envelope: by default stderr receives one JSON line `{"error":{"code":"unsupported_platform","message":"...","exitCode":1,"retryable":false,"hint":"...","details":{...}}}` naming the detected platform, expected package, and GitHub Releases fallback.
Because `unsupported_platform` can only be emitted by the install launcher before the compiled binary starts, it is intentionally launcher-only and not added to the compiled binary's `capacities schema` error catalogue.
When `--pretty` or `--output text` / `--output=text` is present in `process.argv.slice(2)` without conflicting JSON/NDJSON flags, stderr receives plain human-readable text without JSON; conflicting output flags fall back safely to JSON.
No `postinstall` script is used because `--ignore-scripts` and Bun's default untrusted-script policy block lifecycle hooks.

Cross-platform runtime note: `npm install -g`, `npx`, `pnpm`, and `bunx` (which provides a temporary `node` shim when Node is absent) work across macOS, Linux, and Windows.
On macOS and Linux machines with Bun installed and no Node.js on `PATH`, `bun add -g` links `bin/capacities.js` directly into `~/.bun/bin` where the OS evaluates `#!/usr/bin/env node` and fails before JavaScript executes.
We document this limitation explicitly in `README.md` and steer Bun-only users toward `bunx` or standalone GitHub Release binaries.

### Reject SemVer build metadata in release tags

Update `scripts/release.ts` and the delta spec in `specs/release/spec.md` (synced into `openspec/specs/release/spec.md` on post-merge archive) to reject SemVer build metadata (`+...`) in release tags.
npm normalizes versions with `semver.clean`, stripping build metadata on publish, so `v0.1.0-rc.1+build.7` would publish to npm as `0.1.0-rc.1` and collide with `v0.1.0-rc.1`.
Rejecting build metadata at tag validation keeps one exact version string across Git tags, GitHub Releases, compiled binaries, and all six npm packages.

### Non-publishing packaging, lint, and cross-OS install smoke validation

Add a `stage-npm` job and a three-OS `smoke-npm` matrix job (`ubuntu-24.04`, `macos-15`, `windows-2025`) to `.github/workflows/release.yml`, running on pull requests, manual dispatches, and tag pushes right after `collect`.
- `stage-npm` downloads `release-assets`, verifies `checksums.txt`, stages all six packages under `dist/npm/`, and packs them into `dist/npm-tarballs/` with `npm pack --json`. It checks package invariants (no source leakage, exact pinned `optionalDependencies`, zero meta `dependencies`, `registry.npmjs.org` publishConfig, community non-affiliation notice, and Unix mode `0755`), runs `publint` on the staged meta package, writes `tarballs.json` with SHA-512 integrities, and uploads `npm-tarballs` as a workflow artifact.
- `smoke-npm` downloads `npm-tarballs` on Linux, macOS, and Windows, installs the packed meta tarball and matching native platform tarball into an isolated temporary prefix with `npm install --offline --registry http://127.0.0.1:9/ --cache <tmp> --no-audit --no-fund --ignore-scripts --omit=optional` and `npm_config_update_notifier=false`, runs the installed `capacities` bin for `--version`, `version`, and `schema` (asserting exact version, exit code 0, and empty stderr with `CAPACITIES_NO_KEYCHAIN=1`), and verifies the launcher's missing-binary error envelope.
- `smoke-npm` runs on Node 24 without requesting `id-token: write` or making any network requests to `registry.npmjs.org`.

### Trusted npm publishing job (`publish-npm`)

Add a tag-only `publish-npm` job to `.github/workflows/release.yml`:
- Condition: `github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')`
- Dependencies: `needs: [validate, publish, stage-npm, smoke-npm]` (npm never publishes unless GitHub Release creation and all three OS npm smoke tests succeeded).
- Concurrency: job-level `concurrency: { group: npm-publish, cancel-in-progress: false }` so different tag workflows never race on the same npm dist-tag.
- Environment: `environment: npm`
- Permissions: `contents: read` and `id-token: write` only (workflow-level `permissions: {}` stays empty).
- Toolchain: `actions/setup-node` (pinned by full commit SHA) with Node `24` (ships npm `>= 11.5.1` required for native OIDC trusted publishing) and NO `NODE_AUTH_TOKEN` environment variable.
- Dist-tag routing: derived once from `validate` (`prerelease == 'true'` maps to `next`, otherwise `latest`), passed explicitly via `--tag "$NPM_DIST_TAG"` on every `npm publish` call because npm 11 requires `--tag` for prerelease versions.
- Publish order and idempotent retry: `scripts/publish-npm.ts` reads `tarballs.json`, verifies each downloaded `.tgz` SHA-512 integrity against the manifest before touching npm, and iterates the five platform packages first followed by `@devmarkpro/capacities-cli` last.
  For each package, it checks `npm view "<name>@<version>" dist.integrity --registry https://registry.npmjs.org/`.
  If the version does not exist (`E404`), and when publishing with `--tag latest`, it checks `dist-tags.latest` and refuses to move `latest` backward if a strictly newer stable version is already published; otherwise it runs `npm publish <tarball> --access public --provenance --tag <distTag> --registry https://registry.npmjs.org/`.
  If the version already exists and `dist.integrity` matches the staged tarball's SHA-512 integrity, it skips that package and logs the skip so a retry after partial failure completes cleanly.
  If the version already exists with a different integrity, or if the registry lookup fails for any reason other than 404, it fails immediately without overwriting or publishing later packages.

### Security, redaction, and cross-platform implications

- No static `NPM_TOKEN` or `NODE_AUTH_TOKEN` secret is stored in GitHub Actions once OIDC Trusted Publishing is enabled.
- All external GitHub Actions in `release.yml` remain pinned to full 40-character commit SHAs, all checkouts set `persist-credentials: false`, and tag values pass through environment variables instead of shell interpolation.
- `scripts/release-workflow.test.ts` and a dedicated npm publication shell/script test verify least-privilege permissions, `environment: npm`, `id-token: write` confinement, dist-tag routing, integrity-checked idempotent skips, and hard failure on integrity mismatch or lookup error.
- For npm installs on macOS and Windows, `npm` and `bun` fetch tarballs directly over HTTP without setting browser quarantine or Mark-of-the-Web flags, so Gatekeeper and SmartScreen prompts are much less common than with browser downloads. Corporate MDM, EDR, or Windows Defender heuristics can still flag unsigned executables, so `README.md` and `docs/releases.md` state this clearly without recommending global security bypasses.

## Risks / Trade-offs

- Six npm packages need one-time bootstrap and Trusted Publisher configuration on `npmjs.com` -> Document a step-by-step maintainer runbook in `docs/releases.md` (initial placeholder/bootstrap publish of all six names, configure all six Trusted Publishers for `release.yml` + `npm` environment, then enable "Require 2FA and disallow tokens").
- First-ever prerelease publish sets `latest` on npm -> npm always maintains a `latest` dist-tag for a new package even when `--tag next` is passed; document this in `docs/releases.md` so maintainers know `latest` updates cleanly on the first stable release.
- Large platform tarballs (~30 to 35 MB compressed each) -> Only the single matching platform tarball downloads per user install; GitHub-hosted runners have ample memory and bandwidth for sequential `npm publish`, and integrity-verified retries recover safely from transient registry errors.
- `bun add -g` without Node.js on macOS/Linux fails at the OS shebang -> Document Node `>=18`, `bunx`, and standalone GitHub binaries in `README.md` and keep the launcher free of `postinstall` workarounds.
- Stable backport or delayed older tag lower than current `latest` could move `latest` backward -> Job-level `concurrency: { group: npm-publish, cancel-in-progress: false }` serializes publishes across tags, and `scripts/publish-npm.ts` checks `dist-tags.latest` via `Bun.semver.order` and refuses to move `latest` backward.

## Migration Plan

1. Validate the entire packaging, `publint`, and three-OS tarball install smoke path on the PR's dry-run `release.yml` run (`v0.0.0-rc.0`) with zero npm credentials.
2. Merge to `main` and archive this OpenSpec change in a follow-up PR.
3. One-time maintainer bootstrap before the first automated npm tag release:
   - Publish initial bootstrap packages for all six `@devmarkpro/capacities-cli*` names from the logged-in local npm session (or first manual release) so the package pages exist on `npmjs.com`.
   - Create the `npm` GitHub Environment in `devmarkpro/capacities-cli` settings (optionally restricting deployments to `v*.*.*` tags).
   - Configure Trusted Publishing on `npmjs.com` for all six packages pointing to owner `devmarkpro`, repo `capacities-cli`, workflow `release.yml`, and environment `npm`, explicitly enabling direct `npm publish` under Allowed actions, then enable "Require two-factor authentication and disallow tokens".
4. Rollback: reverting the workflow changes stops automated npm releases without affecting already-published versions on npm or GitHub Releases. Never unpublish or overwrite released tags; ship a new patch version for fixes.
