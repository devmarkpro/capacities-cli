# Design

## Context

See `proposal.md` for the motivation and scope.
SDK 1.2.0 embeds a private `publicApiContract` in `dist/index.js` and exports Zod schemas and `PUBLIC_API_VERSION`.
The CLI implements `GET /space` and `GET /space/structures`, and its fixtures already parse against those SDK schemas at module load.
TypeScript 7 does not expose a parser API, and this change adds no parser dependency.

## Goals / Non-Goals

The check must distinguish upstream changes from intentional gaps in CLI endpoint coverage.
It must fail when SDK extraction is incomplete, rather than accepting an empty contract.
It does not change the command pipeline or `CapacitiesHttpClient`.
The SDK is the available upstream contract source; scraping undocumented OpenAPI URLs and calling the live API are out of scope.

## Decisions

### Review the complete SDK surface

Generate `scripts/api-sdk-baseline.json` from the installed SDK through an explicit `--write-baseline` command.
Record the SDK version, API version, endpoint schema bindings and exported schema fingerprints.
Also fingerprint the complete runtime bundle and declaration file as conservative fallbacks.
Also record the CLI route keys and fixture bindings, so deleting a supported route cannot silently reduce coverage.
The baseline is review data, not a second hand-written API type system.
Refreshing it requires reviewing the diff and updating routes and fixtures first.
PR CI and the scheduled job never refresh it.

### Extract without executing the bundle

Use a checked adapter for the pinned bundle's contract section.
Validate the package manifest's import entrypoints, `module` and `types` before reading the supported files.
Reject split-file imports, declaration references and unsupported export layouts instead of accepting a partially inspected package.
Only imports from the already pinned Zod dependency are supported.
Extract every endpoint's method, path, parameter schema, request schema and response schema.
Read the literal contract with balanced delimiters and opaque string/comment tokens, without evaluating it.
Require direct inline `defineContract` definitions and reject aliases, spreads, duplicate paths or missing top-level schema fields.
Resolve runtime schema aliases to their public export names before matching route bindings.
Fingerprint each exported schema's declaration and runtime definition, including recursively referenced definitions, to catch changes that leave fixture samples valid.
The dependency walk includes identifier references conservatively, including references in strings and comments.
Accumulate merged declarations sharing an identifier rather than discarding earlier definitions.
Whole-file hashes catch changes outside the adapter's recognized declaration syntax.
Runtime-only or formatting changes may produce conservative review failures, but they cannot silently count as structural compatibility.

### Validate repository alignment

Compare the installed SDK with the baseline in both directions.
Validate every CLI route's method, path and response-schema identity against SDK exports.
An explicit fixture registry links every fixture export to its CLI route.
Require exact coverage between that registry, fixture exports and route keys, then validate each fixture against its expected SDK response schema.
Check runtime `PUBLIC_API_VERSION` against the declaration and reviewed baseline.
Errors name the changed route, schema or fixture and explain the update needed.

### Keep upstream checks isolated and read-only

The weekly workflow starts from the default branch and installs locked dependencies with lifecycle scripts disabled.
A separate upstream runner resolves `latest` from `registry.npmjs.org`, validates its version and installs that exact SDK in a temporary directory.
Disable cache reuse and set both Bun's cache option and cache environment setting to a directory inside that temporary installation.
It reads the candidate bundle and declarations without importing or executing them, then compares the extracted surface with the baseline.
Every release is compared even when its version is unchanged, so republished differences cannot bypass inspection.
Only logs and the GitHub job summary are written.
A newer version with unchanged content is reported separately from endpoint, schema or runtime drift.
Registry, installation and extraction errors fail the workflow.
Fatal diagnostics go to stderr, with ANSI escapes removed and an error excerpt bounded to 6,000 characters before summary publication.

All jobs have read-only contents permission, timeouts, full-SHA action pins and checkout credential persistence disabled.
No API token or repository write permission is needed.
Scripts use Bun and Node filesystem APIs on macOS, Linux and Windows.
Only the scheduled runner needs network access, and only for public npm packages.

## Risks / Trade-offs

- Risk: the SDK changes its private bundle layout.
  Mitigation: fail extraction with an actionable adapter error and test malformed or partial bundles.
- Risk: type declarations miss runtime-only schema refinements.
  Mitigation: fingerprint each schema's runtime dependencies and retain a whole-bundle fallback.
- Risk: a baseline refresh hides an unimplemented new endpoint.
  Mitigation: review the generated inventory separately from CLI coverage; implementing unrelated commands remains outside this issue.
- Risk: npm is unavailable.
  Mitigation: fail visibly; the installed-SDK PR check remains offline.
