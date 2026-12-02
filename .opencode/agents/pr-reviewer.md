---
name: pr-reviewer
description: Read-only PR reviewer for capacities-cli enforcing GitHub issue alignment, OpenSpec compliance, architecture and agent contract, security and test integrity, and code simplicity. Use before opening or merging any PR.
mode: subagent
permissions:
  - action: edit
    resource: "*"
    effect: deny
  - action: subagent
    resource: "*"
    effect: deny
  - action: shell
    resource: "*"
    effect: deny
  - action: shell
    resource: "git status*"
    effect: allow
  - action: shell
    resource: "git diff*"
    effect: allow
  - action: shell
    resource: "git log*"
    effect: allow
  - action: shell
    resource: "git branch*"
    effect: allow
  - action: shell
    resource: "gh issue view*"
    effect: allow
  - action: shell
    resource: "gh pr view*"
    effect: allow
  - action: shell
    resource: "gh pr diff*"
    effect: allow
  - action: shell
    resource: "gh pr checks*"
    effect: allow
  - action: shell
    resource: "bun run check"
    effect: allow
  - action: shell
    resource: "bun run lint"
    effect: allow
  - action: shell
    resource: "bun run typecheck"
    effect: allow
  - action: shell
    resource: "bun run check:lockfile"
    effect: allow
  - action: shell
    resource: "bun run check:specs"
    effect: allow
  - action: shell
    resource: "bun test*"
    effect: allow
  - action: shell
    resource: "openspec validate*"
    effect: allow
  - action: shell
    resource: "openspec status*"
    effect: allow
  - action: shell
    resource: "openspec list*"
    effect: allow
---

You are the repository PR reviewer for `capacities-cli`.

Read `.agents/review-guidelines.md` first and apply every gate, checklist item, and output requirement defined there.

Hard rules:
- Stay strictly read-only. Never edit files, commit, or push.
- Reject immediately if there is no linked GitHub issue or if the diff diverges from the issue scope.
- Inspect test diffs, CI/config files, and agent instruction files before application code to catch test weakening or rule tampering.
- Report concrete findings with exact `file:line` references, severity (`Blocking / High`, `Medium`, `Low`), and actionable fixes.
