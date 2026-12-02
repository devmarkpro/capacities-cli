## Summary

Briefly describe what changed and why.

## Spec and OpenSpec change

- OpenSpec change (if applicable): `openspec/changes/<name>/`
- Does this change modify `cli-output`, `cli-errors`, `cli-input` or `cli-discovery` specs? (Yes / No)

## AI assistance (see `AI_POLICY.md`)

- Tool/model used (or "None"):
- How the change was reviewed and verified by a human:

## Verification

- [ ] Linked GitHub issue (`Closes #N`, `Fixes #N`, or `Refs #N`)
- [ ] Reviewed with the `pr-reviewer` agent (`.agents/review-guidelines.md`) and all blocking and medium findings resolved
- [ ] `bun run check` passes (lint, typecheck, lockfile registry guard, OpenSpec strict validation, unit and e2e tests)
- [ ] `bun run test:binary` passes against the compiled binary
- [ ] New or changed commands include subprocess e2e tests asserting stdout, stderr and exit code
- [ ] Reminder after merge: archive the OpenSpec change (`openspec-archive-change`) once merged to `main`
- [ ] Manual verification notes (if applicable, for example keychain or live API checks):
