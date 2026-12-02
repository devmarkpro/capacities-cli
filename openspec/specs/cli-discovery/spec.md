# cli-discovery Specification

## Purpose
Defines how the CLI describes itself, so an agent can learn every command, its input and output, and its side effects without reading the source or guessing.

## Requirements

### Requirement: Help text standard
Every command's `--help` SHALL include a one-line summary, a description of what the command does and when to use it, at least one runnable example, and every option with its type, default and environment variable where one applies.
A command with side effects SHALL state them in its help.

#### Scenario: Command help
- **WHEN** `capacities space get --help` runs
- **THEN** the output contains the summary, a when-to-use description, at least one example and the global options

#### Scenario: Every command is documented
- **WHEN** the test suite inspects every registered command
- **THEN** each one has a summary, a description and at least one example

### Requirement: Root help points to discovery and states affiliation
The root `capacities --help` SHALL mention `capacities schema` as the machine-readable way to discover commands.
It SHALL state that the CLI is a community project that is not affiliated with Capacities.

#### Scenario: Root help
- **WHEN** `capacities --help` runs
- **THEN** the output mentions `capacities schema` and contains the non-affiliation notice

### Requirement: Command effect annotations
Every command SHALL declare its effect as `read`, `write` or `destructive`, and whether it is idempotent.
The effect SHALL appear in the command's help and in the schema manifest.

#### Scenario: Read-only command
- **WHEN** the manifest entry for `space get` is inspected
- **THEN** its effect is `read` and it is idempotent

### Requirement: Machine-readable manifest
`capacities schema` SHALL write a JSON manifest containing the CLI name and version, the Capacities API version it targets, the global options, the exit code table, the error codes, and every command with its name, summary, description, effect, idempotency, examples, input JSON Schema and output JSON Schema.
Commands SHALL be sorted by name so the manifest is deterministic.

#### Scenario: Full manifest
- **WHEN** `capacities schema` runs
- **THEN** standard output is one JSON document that lists every registered command, sorted by name, each with an input and output JSON Schema

#### Scenario: Deterministic output
- **WHEN** `capacities schema` runs twice with the same version
- **THEN** both outputs are byte-for-byte identical

### Requirement: Single-command schema
`capacities schema <command...>` SHALL write the manifest entry for one command, addressed by its path, such as `capacities schema space get`.
An unknown command path SHALL fail with a usage error that suggests the closest known commands.

#### Scenario: One command
- **WHEN** `capacities schema space get` runs
- **THEN** standard output is the manifest entry for `space get`

#### Scenario: Unknown command path
- **WHEN** `capacities schema space nope` runs
- **THEN** the command fails with exit code 2 and suggests known `space` commands

### Requirement: Discovery works offline
`capacities schema`, `capacities version` and every `--help` SHALL work without a token, without network access and without a configured keychain.

#### Scenario: No token, no network
- **WHEN** `capacities schema` runs with `CAPACITIES_API_TOKEN` unset and no network
- **THEN** it succeeds with exit code 0

### Requirement: Version information
`capacities --version` SHALL print the CLI version as plain semver.
`capacities version` SHALL report the CLI version, the targeted Capacities API version, the SDK version, the runtime and the platform, and with `--pretty` SHALL include the non-affiliation notice.

#### Scenario: Plain version
- **WHEN** `capacities --version` runs
- **THEN** standard output is the version string followed by a newline

#### Scenario: Detailed version as JSON
- **WHEN** `capacities version --json` runs
- **THEN** the result contains `version`, `apiVersion`, `sdkVersion`, `runtime` and `platform`
