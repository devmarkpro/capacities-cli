# SDK drift checks

`bun run check:api-drift` compares the installed `@capacities/api` SDK with `scripts/api-sdk-baseline.json`, then checks the CLI routes and fixtures.
It runs offline as part of `bun run check` and the PR repository checks job.
It does not call the Capacities API or rewrite the baseline.

The baseline records all SDK endpoints, including endpoints the CLI does not implement yet.
The CLI route and fixture bindings are checked separately, so removing an implemented route cannot silently reduce coverage.
Add a fixture export to `test/fixtures/api.ts` and its route binding (or `null` for void-response routes) to `FIXTURE_BINDINGS` in `check-api-drift.ts` when adding a CLI route.
The check validates every exported fixture and rejects missing or unregistered fixtures.

## Review an SDK update

1. Install the intended SDK version through the normal dependency-update process.
2. Run `bun run check:api-drift` and review each route, schema and API-version difference.
3. Update affected routes and fixtures, and decide separately whether to implement new upstream endpoints.
4. Run `bun run scripts/check-api-drift.ts --write-baseline` only after reviewing those changes.
5. Review the generated baseline diff, then run `bun run check` and `bun run test:binary`.

Do not hand-edit the generated baseline or refresh it just to make a failing check pass.
The SDK's private bundle format is not a compatibility guarantee.
An extraction failure requires reviewing `dist/index.js` and `dist/index.d.ts` and updating the checked adapter before refreshing the baseline.
The adapter validates package entrypoints and supports a single-file SDK with one named export block per entry file.
Imported chunks, declaration references, computed or aliased contract members and spreads require an adapter update.
Contract fields are read from their owning object, never from response examples or comments.
Runtime schema export aliases are resolved to public names.
Runtime and declaration fingerprints deliberately report conservative review signals, including formatting or implementation changes that may not affect API compatibility.
Per-schema fingerprints include referenced type aliases and runtime definitions, so changes to shared helpers can name the affected exported schemas.
Whole-file fingerprints also catch changes outside the adapter's recognized definition syntax.

## Weekly upstream check

The `Upstream API drift` workflow runs every Monday at 07:37 UTC and can also be started manually.
It checks the default branch, installs locked dependencies and runs `bun run check:api-upstream`.
The runner reads npm's `latest` metadata, installs that exact SDK release in a temporary directory with lifecycle scripts disabled and inspects its bundle without executing it.
It disables cache reuse and isolates both the cache option and environment setting, so an earlier installed copy cannot hide republished bytes.
It compares the complete candidate SDK surface even when the package version has not changed.

New, removed or changed endpoints and schemas, API-version changes and runtime differences fail the workflow.
A newer release with unchanged content is reported without failing.
Registry, install and extraction failures also fail, with no compatibility conclusion.
Fatal diagnostics use stderr, and error excerpts in logs and summaries are ANSI-free and bounded to 6,000 characters.
Results appear in the workflow log and GitHub job summary.
The workflow has read-only repository permission and never opens PRs, updates dependencies, refreshes the baseline or pushes commits.
It checks the published SDK contract, not the live service or an undocumented OpenAPI endpoint.
