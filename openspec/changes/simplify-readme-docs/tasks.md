# Tasks

## 1. Logo assets and repository guidelines

- [x] 1.1 Add `docs/assets/capacities-word-logo-black.png` and dark-mode variant `docs/assets/capacities-word-logo-white.png`.
- [x] 1.2 Update `AGENTS.md`, `openspec/config.yaml`, and `.agents/review-guidelines.md` to permit visual logo attribution alongside the prominent non-affiliation notice while keeping `@capacities` scope and official-tool claims forbidden.

## 2. Rewrite and split documentation

- [x] 2.1 Rewrite `README.md` to be short and direct (logo, what it is with Capacities website/developer/API reference links, prominent non-affiliation notice below the opener, install, authentication, usage, and links to supporting docs).
- [x] 2.2 Create `docs/agents.md` holding agent output modes, stream rules, `schema` self-discovery, `doctor` behavior, and semantic exit codes.
- [x] 2.3 Update `docs/releases.md` to hold full npm install/uninstall commands, supported platforms and runtimes, the `bun add -g` caveat, and unsigned-binary notes for npm installs alongside the existing standalone download and trusted-publishing sections.
- [x] 2.4 Update `CONTRIBUTING.md` to include source-build instructions (`bun run build`, `bun run dev`) moved from `README.md`.
- [x] 2.5 Run the `write-like-mark` checker (`check_draft.py --genre doc`) across `README.md`, `docs/agents.md`, `docs/releases.md`, and `CONTRIBUTING.md` and resolve all failures and actionable warnings.

## 3. Verification and review

- [x] 3.1 Run `bun run check` (including `bun run check:specs`) and `bun run test:binary`.
- [x] 3.2 Run the read-only `pr-reviewer` subagent against the branch diff and Issue #46, and resolve all blocking and medium findings before opening the PR.
