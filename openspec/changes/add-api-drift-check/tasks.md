# Tasks

## 1. Offline alignment

- [x] 1.1 Implement checked SDK extraction and bidirectional baseline comparison; verify matching, added, removed, changed and malformed-contract cases with unit tests.
- [x] 1.2 Add route and fixture coverage validation and generate the reviewed SDK baseline; verify missing routes, wrong schema bindings, invalid or missing fixtures and API-version mismatches with unit and subprocess tests.
- [x] 1.3 Document baseline review and refresh commands in `scripts/README.md`; verify the offline check and explicit baseline-generation command.

## 2. CI and upstream reporting

- [x] 2.1 Add an isolated upstream SDK runner with registry error handling and job-summary reporting; test against a local registry and synthetic candidate packages without live Capacities requests.
- [x] 2.2 Wire the offline check into `package.json` and PR `repo-checks`, and add the weekly workflow; verify workflow parsing, per-job permissions, SHA pins, checkout settings and timeouts.

## 3. Integration and delivery

- [x] 3.1 Run `bun run check` and `bun run test:binary`, and resolve all failures.
- [ ] 3.2 Run fresh-context, read-only `pr-reviewer` against the complete branch diff and issue #14, obtain the requested Astra and Neon high cross-model approvals, and resolve every blocking and medium finding.
- [ ] 3.3 Open the issue-linked PR targeting `main` with the repository template and AI disclosure, then verify all CI checks pass.

## Workflow follow-up

- Keep this change active in the implementation PR.
- Archive only after the PR has merged to `main`, in a separate follow-up.
