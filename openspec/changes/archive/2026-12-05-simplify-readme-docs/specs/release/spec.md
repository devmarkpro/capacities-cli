# Spec Delta

## MODIFIED Requirements

### Requirement: npm installation and bootstrap documentation
`README.md` SHALL provide concise npm install and run commands, a prominent non-affiliation notice, and a link to `docs/releases.md`.
`docs/releases.md` SHALL document npm uninstallation, supported platforms and runtimes, unsigned-binary limitations for npm installs, and the maintainer runbook for bootstrapping all six packages on `registry.npmjs.org` and configuring npm OIDC Trusted Publishing for `release.yml` and the `npm` GitHub Environment.

#### Scenario: User follows npm installation documentation
- **WHEN** a user reads `README.md` and follows its link to `docs/releases.md`
- **THEN** `README.md` provides concise `npm install -g`, `npx`, and `bunx` commands, a prominent community non-affiliation notice, and a link to `docs/releases.md`
- **AND** `docs/releases.md` provides npm uninstallation commands, supported platforms and runtimes, the note that `bun add -g` without Node.js on macOS or Linux is not supported by the Node-shebang launcher, and the remaining unsigned-binary limitations for npm installs

#### Scenario: Maintainer configures npm trusted publishing
- **WHEN** a maintainer reads `docs/releases.md`
- **THEN** they can follow the one-time six-package bootstrap steps, link each package's npmjs.com Trusted Publisher to `release.yml` and the `npm` GitHub Environment, disable static publish tokens, and see the caveat that a package's first-ever prerelease publish also sets `latest` until the first stable release
