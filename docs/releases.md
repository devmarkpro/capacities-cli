# Releases

`capacities-cli` is a community project and is not affiliated with, endorsed by, or maintained by Capacities.
Releases ship standalone executables that run without a separate Bun installation.

## Install with npm

Install `@devmarkpro/capacities-cli` from the public npm registry (`https://registry.npmjs.org/`).
You do not need Bun installed, because npm downloads the matching native binary through `optionalDependencies`.

```bash
# Latest stable release
npm install -g @devmarkpro/capacities-cli
capacities --version

# Prerelease from the next dist-tag
npm install -g @devmarkpro/capacities-cli@next

# Run without installing globally
npx @devmarkpro/capacities-cli --version
bunx @devmarkpro/capacities-cli --version

# Uninstall
npm uninstall -g @devmarkpro/capacities-cli
```

Supported npm targets are macOS ARM64 and x64, Linux x64 and ARM64 (glibc only, not Alpine/musl), and Windows x64.
Keep optional dependencies enabled and do not pass `--no-optional` or `--omit=optional`.
Global installs through `npm`, `npx`, and `pnpm` require Node.js 18 or newer for the small launcher script, while `bunx` also works without Node.js.
On macOS and Linux machines without Node.js on `PATH`, `bun add -g @devmarkpro/capacities-cli` is not supported because the launcher uses `#!/usr/bin/env node`. Use `bunx` or a standalone binary from GitHub Releases instead.

Because `npm` and `bun` fetch tarballs directly over HTTP, they do not attach macOS `com.apple.quarantine` or Windows Mark-of-the-Web flags, so browser Gatekeeper and SmartScreen warnings usually do not appear.
The embedded executables are still unsigned, so corporate MDM, EDR, or Windows Defender heuristics can still inspect or block them.

## Download and verify standalone binaries

Pick a version from [GitHub Releases](https://github.com/devmarkpro/capacities-cli/releases) and download its `checksums.txt` alongside the matching binary:

- Apple Silicon: `capacities-<tag>-darwin-arm64`
- Intel Mac: `capacities-<tag>-darwin-x64`
- Linux x64: `capacities-<tag>-linux-x64`
- Linux ARM64: `capacities-<tag>-linux-arm64`
- Windows x64: `capacities-<tag>-windows-x64.exe`

Linux builds target glibc, not Alpine/musl.
x64 Linux and Windows builds use Bun's baseline CPU target.
Tags include the leading `v`, for example `v0.1.0-rc.1`.
Release candidates are published as prereleases and do not replace the latest stable version.

Verify the SHA-256 digest against the matching line in `checksums.txt` before running the binary.
For example, on macOS ARM64:

```bash
TAG=v0.1.0 # Replace with the version you downloaded.
shasum -a 256 "capacities-$TAG-darwin-arm64"
gh attestation verify "capacities-$TAG-darwin-arm64" \
  --repo devmarkpro/capacities-cli \
  --signer-workflow devmarkpro/capacities-cli/.github/workflows/release.yml \
  --source-ref "refs/tags/$TAG"
chmod +x "capacities-$TAG-darwin-arm64"
mv "capacities-$TAG-darwin-arm64" capacities
./capacities --version
```

On Linux, use `sha256sum` and the matching Linux filename.
On Windows PowerShell:

```powershell
$tag = 'v0.1.0' # Replace with the version you downloaded.
Get-FileHash ".\capacities-$tag-windows-x64.exe" -Algorithm SHA256
gh attestation verify ".\capacities-$tag-windows-x64.exe" --repo devmarkpro/capacities-cli --signer-workflow devmarkpro/capacities-cli/.github/workflows/release.yml --source-ref "refs/tags/$tag"
Rename-Item ".\capacities-$tag-windows-x64.exe" capacities.exe
.\capacities.exe --version
```

Compare the printed hash with `checksums.txt` and make sure attestation verification succeeds before renaming or running the binary.
GitHub CLI authentication may be needed to fetch attestations.
Checksums prove byte integrity, and attestations prove which repository workflow produced those bytes.
Neither establishes that the program is safe or carries an OS-trusted publisher identity.

### macOS and Windows signing

macOS binaries are not Developer ID signed or notarized.
Bun may apply an ad-hoc Mach-O signature, which does not identify a verified publisher.
Gatekeeper may block a downloaded executable or report that the developer cannot be verified.
After verifying its origin, use the per-application approval in macOS Privacy & Security if appropriate, or build from source.
Do not disable Gatekeeper globally.

Windows binaries are not Authenticode signed, so SmartScreen may warn about an unknown publisher or an unrecognized app.
Verify the download before deciding whether to approve that executable, or build from source.
Do not disable SmartScreen globally.
Code signing is deferred until the project has a managed signing identity and credentials.

## Maintainer release flow

The Git tag is the version source of truth for both published binaries and npm packages.
Use a complete SemVer tag with a `v` prefix and optional prerelease identifier, such as `v0.1.0` or `v0.1.0-rc.1`.
Malformed tags, `v0.0.0`, and SemVer build metadata (`+...`) fail validation because npm strips build metadata on publish and both channels must share one exact version string.
The root `package.json` stays at `0.0.0` with `"private": true` as a development fallback so raw TypeScript source cannot be published by accident.
Release builds inject the tag version at compile time, so runtime environment variables and nearby package files cannot override it.

1. Merge reviewed changes into `main` and wait for CI.
2. Review the changes since the previous release and pick the right SemVer bump.
3. Make sure the manual macOS keychain and live API checks from [issue #3](https://github.com/devmarkpro/capacities-cli/issues/3) are completed before the first public release.
4. On the reviewed commit, create and push an annotated tag:

```bash
git tag -a v0.1.0 -m 'Release v0.1.0'
git push origin v0.1.0
```

The workflow runs repository checks, builds and tests all five native targets, checksums the exact binary set, and creates GitHub provenance attestations.
It also stages, packs, lints (`publint`), and install-smoke-tests all six npm tarballs across Linux, macOS, and Windows.
It then generates release notes through GitHub's release-notes API, attaches the same text as `CHANGELOG.md`, and publishes a GitHub Release with all assets.
GitHub selects the previous release boundary for generated notes, so keep merged PR titles descriptive and Conventional Commits compliant.
Never edit `CHANGELOG.md` by hand, since it is a generated release asset and not a maintained source file.
The workflow never writes commits or chooses the next version.

Once the GitHub Release and all three OS npm smoke tests pass, `publish-npm` runs in the `npm` GitHub Environment.
It publishes strictly to `https://registry.npmjs.org/` using npm OIDC Trusted Publishing with provenance and no static npm tokens.
The five platform packages (`@devmarkpro/capacities-cli-darwin-arm64`, `@devmarkpro/capacities-cli-darwin-x64`, `@devmarkpro/capacities-cli-linux-x64`, `@devmarkpro/capacities-cli-linux-arm64`, and `@devmarkpro/capacities-cli-windows-x64`) publish first, followed by `@devmarkpro/capacities-cli` last.
Prerelease tags publish with `--tag next` and stable tags publish with `--tag latest`.
Before each publish, `scripts/publish-npm.ts` queries `dist.integrity` on `registry.npmjs.org`.
An already-published version with matching SHA-512 integrity is skipped so retries after a partial failure finish cleanly, while any integrity mismatch fails without overwriting.

Any failed build, smoke test, e2e check, checksum check, or attestation blocks GitHub Release publication.
Any failed npm staging, `publint`, or three-OS npm smoke check blocks npm publication.
Existing releases are never overwritten.
If publication fails after draft creation, inspect the draft, run logs, and assets before explicitly deleting only that failed draft and retrying.
Do not delete or move a published tag; publish a new version for corrections.
Reverting the workflow stops future automated releases without changing existing downloads or npm versions.

### One-time npm Trusted Publishing bootstrap

npm requires each package name to exist on `https://registry.npmjs.org/` before you can attach an OIDC Trusted Publisher on `npmjs.com`.
Complete this once before relying on tag-triggered npm publication:

1. From an authenticated local npm session (`npm whoami`) with publish access to `@devmarkpro`, publish an initial bootstrap version (for example `0.0.0-bootstrap.0` under `--tag bootstrap`) for all six package names:
   - `@devmarkpro/capacities-cli-darwin-arm64`
   - `@devmarkpro/capacities-cli-darwin-x64`
   - `@devmarkpro/capacities-cli-linux-x64`
   - `@devmarkpro/capacities-cli-linux-arm64`
   - `@devmarkpro/capacities-cli-windows-x64`
   - `@devmarkpro/capacities-cli`
2. In GitHub repository settings for `devmarkpro/capacities-cli`, create a Deployment Environment named `npm` (optionally restrict deployments to `v*.*.*` tags or require maintainer approval).
3. On `npmjs.com`, open each of the six packages under **Settings -> Trusted Publisher**, select **GitHub Actions**, and configure:
   - Organization or user: `devmarkpro`
   - Repository: `capacities-cli`
   - Workflow filename: `release.yml`
   - Environment name: `npm`
   - Allowed actions: select direct **`npm publish`** (Trusted Publishers created after September 3, 2026 allow only `npm stage publish` by default, so omitting direct `npm publish` causes the workflow's `npm publish` step to fail).
4. On each package's npm access settings, select **Require two-factor authentication and disallow tokens** so no static publish token can publish outside OIDC.

Note: on npm, the very first publish of a brand-new package also points `latest` at that version even when `--tag bootstrap` or `--tag next` is passed.
Publishing a clearly marked `0.0.0-bootstrap.0` version makes that placeholder obvious until the first stable tag (for example `v0.1.0`) is published with `--tag latest`, or until a maintainer points `latest` with `npm dist-tag`.

## Local and PR validation

Pull requests and manual workflow dispatches run the same five-target build, test, checksum, npm staging, `publint`, and three-OS npm tarball install smoke jobs using `v0.0.0-rc.0`.
They keep `release-assets` and `npm-tarballs` as workflow artifacts without attesting, requesting npm OIDC credentials, or publishing.
A passing PR run validates both GitHub Release and npm packaging without creating a public release.

From the repository root with the pinned Bun version and Node.js 24 installed:

```bash
bun install --frozen-lockfile
bun run check
bun run test:binary
bun run release:build v0.1.0-rc.1 darwin-arm64
bun run release:smoke v0.1.0-rc.1 darwin-arm64
```

Replace `darwin-arm64` with your native target to run smoke tests.
`release:build` supports cross-compilation, while `release:smoke` requires a matching native OS and architecture.
The smoke script checks offline discovery from an isolated directory and then runs the full subprocess e2e suite against the compiled binary.
Tests use only the fake API server and never touch the real keychain.

To exercise checksums and npm tarball staging and smoke locally, build all five targets for the same tag into `dist/release`, then run:

```bash
bun run release:checksums v0.1.0-rc.1 dist/release
bun run release:checksums v0.1.0-rc.1 dist/release --verify
bun run release:npm:stage v0.1.0-rc.1 dist/release dist/npm dist/npm-tarballs
bun run release:npm:smoke v0.1.0-rc.1 dist/npm-tarballs
```

Missing, empty, unexpected, or non-regular binary files fail validation.
Verification also fails if any bytes differ from `checksums.txt`.
Keep only one release's five binaries and its checksum file in that directory.
Build output is ignored by Git.
