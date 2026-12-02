# Proposal

## Why

[Issue #14](https://github.com/devmarkpro/capacities-cli/issues/14) asks for early detection of API and SDK drift.
The CLI currently implements two SDK endpoints, but has no check for upstream additions or for route and fixture alignment after an SDK update.

## What Changes

- Add an offline check against the installed SDK contract, exported schemas, fixtures and `PUBLIC_API_VERSION`.
- Record the complete SDK surface in a reviewed baseline, including endpoints not yet implemented by the CLI.
- Add negative tests for missing, removed and mismatched routes, schemas, fixtures and versions.
- Run the check through `bun run check` and the PR `repo-checks` job.
- Add a weekly and manually triggered workflow that compares the latest published SDK with the reviewed baseline and reports differences in logs and the job summary.

## Capabilities

### New Capabilities

None.
This is repository tooling with `skip_specs: true`.

### Modified Capabilities

None.
The shipped CLI contract remains unchanged.

## Impact

Changes are limited to repository scripts, a generated SDK baseline, package check wiring, CI workflows and this active OpenSpec change.
Contract extraction uses a checked adapter for the installed SDK bundle layout and adds no dependencies.
No new CLI commands, live Capacities requests, automatic dependency upgrades, commits to `main`, or OpenSpec archive are in scope.
