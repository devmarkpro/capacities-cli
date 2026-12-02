# AI Contribution Policy

`capacities-cli` is built for AI agents and welcomes AI-assisted contributions.
This policy explains what we expect when AI tools are used to create issues, specs, code, tests, or documentation.

## AI assistance is welcome

You are welcome to use coding agents and LLMs (such as Claude Code, Codex, Cursor, OpenCode, or Google Antigravity) to research, draft specs, write code, write tests, or improve grammar and clarity.
This repository provides `AGENTS.md`, `openspec/`, contributor skills, and `pr-reviewer` specifically to support high-quality AI-assisted workflows.

## Human accountability

A human contributor is accountable for every line submitted:

- Read, understand, and verify the full diff before opening a pull request.
- Test the change yourself (`bun run check` and `bun run test:binary`) and confirm every added or changed test fails when the underlying behavior breaks.
- Answer maintainer review questions yourself in your own words (using AI to edit grammar or clarity of your own reply is fine, but do not paste unreviewed AI replies).
- Ensure any contributed code complies with the repository's MIT license and does not copy incompatible third-party code.

## Required workflow for AI-assisted PRs

Every AI-assisted pull request must:

1. Link to an existing GitHub issue (`Closes #N`, `Fixes #N`, or `Refs #N`) and stay within its scope.
2. Follow `CONTRIBUTING.md` and the OpenSpec workflow for behavioral changes.
3. Run the read-only `pr-reviewer` agent (`.agents/review-guidelines.md`) and resolve all blocking and medium findings before requesting review.
4. Fill out the pull request template completely, including the short AI assistance note.

## What is not accepted

- Unsolicited pull requests opened autonomously by bots or agents with no human reviewing and owning the change.
- Unverified AI-generated bug reports or security advisories that a human has not reproduced.
- Drive-by refactoring, speculative abstractions, or weakened/deleted tests introduced to make CI green.

## Disclosure

If AI tools meaningfully assisted with your pull request, include a brief note in the PR description stating which tool/model you used, what it helped with, and how you verified the change.
Disclosure helps reviewers focus their attention and never lowers or raises the bar compared to any other contribution.

## Enforcement

Maintainers may close pull requests or issues that clearly violate this policy (for example unlinked autonomous submissions or diffs the author cannot explain) without extended review.
If you think a closure was a mistake, reply on the issue or pull request and a maintainer will take another look.
