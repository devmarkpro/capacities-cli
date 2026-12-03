# Tasks

## 1. Release Identity and npm Package Metadata

- [x] 1.1 Update `scripts/release.ts` to reject SemVer build metadata (`+...`), export the five npm platform package descriptors (`name`, `os`, `cpu`, optional `libc`, binary filename) and npm dist-tag helper (`prerelease ? "next" : "latest"`), and update `scripts/release.test.ts` to verify valid tags, rejected `+build` tags, and dist-tag routing (`bun test scripts/release.test.ts`).

## 2. Self-Contained CJS Launcher

- [x] 2.1 Create the plain CommonJS launcher `npm/bin/capacities.js` (`#!/usr/bin/env node`) that resolves the platform package via `require.resolve`, runs the binary with `spawnSync(..., { stdio: "inherit", windowsHide: true })`, ignores parent `SIGINT` while the child runs, forwards exit status or termination signals, and emits structured JSON (`{"error":{"code":"unsupported_platform",...}}`) or `--pretty` / `--output text` stderr errors with empty stdout and exit code 1 on unsupported platform, missing optional dependency, or `ENOENT`/`EACCES` spawn failure; add subprocess tests in `scripts/npm-launcher.test.ts` covering happy passthrough, signal/exit codes, missing optional package, unsupported platform, spawn failure, and JSON vs text error output (`bun test scripts/npm-launcher.test.ts`).

## 3. Staged npm Packaging and Local Install Smoke Verification

- [x] 3.1 Implement `scripts/stage-npm.ts` (and wire `release:npm:stage` / `release:npm:smoke` scripts in `package.json`, keeping root `"private": true`) to stage all six public packages under `dist/npm/` from the checksum-verified `dist/release/` binaries, set `0755` permissions on Unix binaries without modifying darwin binary bytes, pack tarballs with `npm pack --json` into `dist/npm-tarballs/`, verify package invariants (exact-pinned `optionalDependencies`, zero meta `dependencies`, `registry.npmjs.org` publishConfig, matching `repository.url`, community non-affiliation description, no source leakage), run `publint` on the staged meta package, and write `tarballs.json` with SHA-512 integrities; add unit tests in `scripts/stage-npm.test.ts` (`bun test scripts/stage-npm.test.ts`).
- [x] 3.2 Implement `scripts/smoke-npm.ts` to install the packed meta tarball and native platform tarball into an isolated temporary prefix with `npm install --no-audit --no-fund --ignore-scripts` and verify that the installed `capacities` executable passes `--version`, `version`, and `schema` (exit 0, empty stderr, exact release version) plus missing-binary error behavior; verify locally with `bun run release:build` and `bun run release:npm:smoke` for the host target.

## 4. Trusted npm Publishing Script

- [x] 4.1 Implement `scripts/publish-npm.ts` (and wire `release:npm:publish` in `package.json`) to verify local tarball SHA-512 integrities against `tarballs.json`, publish the five platform packages first and `@devmarkpro/capacities-cli` last strictly to `https://registry.npmjs.org/` with `--access public --provenance --tag <next|latest>`, check `npm view <pkg>@<version> dist.integrity` first to skip already-published identical tarballs, and fail hard on integrity mismatch or non-404 registry errors; add unit and fake-`npm` subprocess tests in `scripts/publish-npm.test.ts` covering stable, prerelease, partial-retry skip, integrity conflict, lookup error, and publish ordering (`bun test scripts/publish-npm.test.ts`).

## 5. Release Workflow and Security Boundaries

- [x] 5.1 Update `.github/workflows/release.yml` to add `npm_dist_tag` output in `validate`, add `stage-npm` and three-OS `smoke-npm` (`ubuntu-24.04`, `macos-15`, `windows-2025`) jobs on pull requests, manual dispatches, and tags (without `id-token: write`), and add the tag-only `publish-npm` job (`needs: [validate, publish, stage-npm, smoke-npm]`, `environment: npm`, `permissions: { contents: read, id-token: write }`, Node 24 pinned by SHA, no `NODE_AUTH_TOKEN`); update `scripts/release-workflow.test.ts` to enforce workflow permissions, SHA pinning, job dependencies, `environment: npm`, and absence of static npm tokens (`bun test scripts/release-workflow.test.ts scripts/release-publication.test.ts`).

## 6. User and Maintainer Documentation

- [x] 6.1 Update `README.md` with npm installation (`npm install -g`, `npx`, `bunx`), uninstallation, supported platforms and runtimes (including the `bun add -g` without Node.js caveat and unsigned-binary limitation), and update `docs/releases.md` with the npm release flow, build-metadata tag restriction, local npm staging/smoke validation commands, and the one-time six-package bootstrap and npmjs.com Trusted Publisher runbook; verify every documented local script command name matches `package.json`.

## 7. Full Integration Verification and Review

- [x] 7.1 Run `bun run check`, `bun run test:binary`, and `bun run test:coverage && bun run check:coverage`, confirming all lint, typecheck, lockfile, OpenSpec, API-drift, unit, e2e, binary, and coverage gates pass.
- [x] 7.2 Run the read-only `pr-reviewer` subagent against the branch diff and Issue #12, and resolve all blocking and medium findings before opening the pull request.

## Workflow follow-up

- One-time maintainer bootstrap before the first automated npm tag release: publish the six initial bootstrap packages from the logged-in local npm account, create the `npm` GitHub Environment, configure Trusted Publishing for all six packages on `npmjs.com` (`release.yml` + `npm`), and enable "Require two-factor authentication and disallow tokens".
- Archive `openspec/changes/add-npm-trusted-publishing` only after the pull request is merged into `main`, then verify `bun run check:specs`.
