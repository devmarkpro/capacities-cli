## Summary

Briefly describe what changed and why.

## Spec and OpenSpec change

- OpenSpec change (if applicable): `openspec/changes/<name>/`
- Does this change modify `cli-output`, `cli-errors`, `cli-input` or `cli-discovery` specs? (Yes / No)

## Verification

- [ ] `bun run check` passes (lint, typecheck, lockfile registry guard, unit and e2e tests)
- [ ] `bun run test:binary` passes against the compiled binary
- [ ] `openspec validate --all --strict` passes
- [ ] New or changed commands include subprocess e2e tests asserting stdout, stderr and exit code
- [ ] Manual verification notes (if applicable, for example keychain or live API checks):
