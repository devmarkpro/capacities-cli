# Releases

`capacities-cli` is a community project, not affiliated with, endorsed by, or maintained by Capacities.
Releases provide standalone executables without a separate Bun installation.

## Download and verify

Choose a version from [GitHub Releases](https://github.com/devmarkpro/capacities-cli/releases) and download its `checksums.txt` and the matching binary:

- Apple Silicon: `capacities-<tag>-darwin-arm64`
- Intel Mac: `capacities-<tag>-darwin-x64`
- Linux x64: `capacities-<tag>-linux-x64`
- Linux ARM64: `capacities-<tag>-linux-arm64`
- Windows x64: `capacities-<tag>-windows-x64.exe`

Linux builds target glibc, not Alpine/musl.
x64 Linux and Windows builds use Bun's baseline CPU target.
The tag includes `v`, for example `v0.1.0-rc.1`.
Release candidates appear under prereleases and do not replace the latest stable version.

Verify the SHA-256 digest against the matching line in `checksums.txt` before execution.
For example, after downloading a macOS ARM64 release:

```bash
TAG=v0.1.0-rc.1 # Replace with the version you downloaded.
shasum -a 256 "capacities-$TAG-darwin-arm64"
gh attestation verify "capacities-$TAG-darwin-arm64" \
  --repo devmarkpro/capacities-cli \
  --signer-workflow devmarkpro/capacities-cli/.github/workflows/release.yml \
  --source-ref "refs/tags/$TAG"
chmod +x "capacities-$TAG-darwin-arm64"
mv "capacities-$TAG-darwin-arm64" capacities
./capacities --version
```

On Linux, use `sha256sum` and the appropriate Linux filename instead of `shasum` and the macOS filename.
On Windows PowerShell:

```powershell
$tag = 'v0.1.0-rc.1' # Replace with the version you downloaded.
Get-FileHash ".\capacities-$tag-windows-x64.exe" -Algorithm SHA256
gh attestation verify ".\capacities-$tag-windows-x64.exe" --repo devmarkpro/capacities-cli --signer-workflow devmarkpro/capacities-cli/.github/workflows/release.yml --source-ref "refs/tags/$tag"
Rename-Item ".\capacities-$tag-windows-x64.exe" capacities.exe
.\capacities.exe --version
```

Compare the printed hash with `checksums.txt` and require successful attestation verification before continuing to the rename and execution steps.
GitHub CLI authentication may be needed for attestation retrieval.
Checksums establish byte integrity; attestations establish which repository workflow produced those bytes.
Neither establishes that the program is safe or has an OS-trusted publisher identity.

### macOS and Windows signing

macOS binaries are not Developer ID signed or notarized.
Bun may apply an ad-hoc Mach-O signature, which does not identify a verified publisher.
Gatekeeper may block a downloaded executable or report that the developer cannot be verified.
After verifying its origin, use the per-application approval in macOS Privacy & Security if appropriate, or build from source.
Do not disable Gatekeeper globally.

Windows binaries are not Authenticode signed, so SmartScreen may warn about an unknown publisher or an unrecognized app.
Verify the download before deciding whether to approve that executable, or build from source.
Do not disable SmartScreen globally.
Signing is deferred until the project has a managed signing identity and credentials.

## Maintainer release flow

The Git tag is the version source of truth for published binaries.
Use a complete SemVer tag with a `v` prefix, including optional prerelease or build metadata: `v0.1.0`, `v0.1.0-rc.1`, or `v0.1.0-rc.1+build.7`.
Malformed tags and `v0.0.0` fail validation.
The private source package's `0.0.0` is only the development fallback.
Release builds inject the tag version at compile time, so runtime environment variables and local package files cannot change it.

1. Merge reviewed changes into `main` and wait for CI.
2. Review the changes since the previous release and choose the appropriate SemVer bump.
3. Complete the manual macOS keychain and live API checks recommended in [issue #3](https://github.com/devmarkpro/capacities-cli/issues/3) before the first public release.
4. On the reviewed commit, create and push an annotated tag:

```bash
git tag -a v0.1.0-rc.1 -m 'Release v0.1.0-rc.1'
git push origin v0.1.0-rc.1
```

The workflow runs repository checks, builds and tests all five native targets, checksums the exact binary set, and creates GitHub provenance attestations.
It then generates notes through GitHub's release-notes API, attaches the same text as `CHANGELOG.md`, and publishes a draft containing all assets.
GitHub selects the previous release boundary for generated notes.
Keep merged PR titles descriptive and Conventional Commits compliant.
Never hand-edit `CHANGELOG.md`; it is a generated release asset, not a maintained source file.
The workflow does not write commits or choose the next version.

Any failed build, smoke test, e2e check, checksum check, or attestation blocks publication.
Existing releases are never overwritten.
If publication fails after draft creation, inspect the draft, run logs, and assets before explicitly deleting only that failed draft and retrying.
Do not delete or move a published tag; publish a new version for corrections.
Reverting the workflow stops future automated releases without changing existing downloads.

## Local and PR validation

Pull requests and manual workflow dispatches run the same five-target build, test, and checksum jobs using `v0.0.0-rc.0`.
They retain workflow artifacts but do not attest or publish them.
A passing PR run validates the pipeline without creating a public prerelease.

From the repository root with the pinned Bun version installed:

```bash
bun install --frozen-lockfile
bun run check
bun run test:binary
bun run release:build v0.1.0-rc.1 darwin-arm64
bun run release:smoke v0.1.0-rc.1 darwin-arm64
```

Replace `darwin-arm64` with your native target to run smoke tests.
Build supports cross-compilation, but smoke requires a matching native OS and architecture.
It checks offline discovery from an isolated directory and then runs the full subprocess e2e suite against the compiled binary.
Tests use only the fake API server and never access the real keychain.

To exercise checksums locally, build all five targets for the same tag into `dist/release`, then run:

```bash
bun run release:checksums v0.1.0-rc.1 dist/release
bun run release:checksums v0.1.0-rc.1 dist/release --verify
```

Missing, empty, unexpected, or non-regular binary files fail validation.
Verification also fails if any bytes differ from `checksums.txt`.
Keep only one release's five binaries and its checksum file in that directory.
Build output is ignored by Git.
