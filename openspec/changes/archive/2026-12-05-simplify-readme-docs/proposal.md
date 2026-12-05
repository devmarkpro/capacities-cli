# Proposal: Simplify README and split supporting documentation

Issue #46.

## Why

`README.md` currently mixes quickstart instructions with npm platform caveats, source-build steps, and detailed agent contract internals. New users should be able to scan the README and immediately understand what `capacities-cli` is, how to install it, and how to run it, with links to Capacities and to dedicated docs for deeper reference material.

## What changes

- Shorten `README.md` to cover what the CLI is, links to Capacities (`https://capacities.io/`, `https://developers.capacities.io/`, `https://developers.capacities.io/api/reference/`), the Capacities wordmark logo (light and dark variants), a prominent non-affiliation callout below the opener, installation, authentication, and usage examples.
- Move detailed npm install/uninstall, platform, runtime, and unsigned-binary caveats from `README.md` into `docs/releases.md`, and link to `docs/releases.md` from `README.md`.
- Move agent output modes, `schema` self-discovery, `doctor` behavior, and semantic exit codes into `docs/agents.md`.
- Move source-build instructions into `CONTRIBUTING.md`.
- Update `AGENTS.md`, `openspec/config.yaml`, and `.agents/review-guidelines.md` to allow Capacities logo attribution alongside the prominent non-affiliation notice while continuing to forbid the `@capacities` npm scope and any wording that suggests an official tool.
- Update the `release` capability specification so `README.md` holds concise npm install/run commands and links to `docs/releases.md` for full npm platform, runtime, uninstall, and signing details.

## Out of scope

- Any changes to CLI runtime behavior, commands, flags, output schemas, or release scripts.
- Changes to `scripts/stage-npm.ts` or npm package contents (the published meta package continues to ship `README.md`, `LICENSE`, and `bin/capacities.js`).
