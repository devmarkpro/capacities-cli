# Spec Delta

## MODIFIED Requirements

### Requirement: Output mode selection
The CLI SHALL support the global option `--output <mode>` with the modes `json`, `ndjson` and `text`, `--pretty` as an alias for `--output text`, and `--json` as an alias for `--output json`.
The default mode SHALL be `json`, whether or not standard output is a terminal.
The output mode SHALL NOT be read from an environment variable.
Exception: `capacities completion` SHALL output raw text by default unless `--json` or `--output json|ndjson` is set, while stderr stays JSON by default.

#### Scenario: JSON by default in a pipe
- **WHEN** a command runs with standard output redirected to a pipe or file and no output option
- **THEN** the result is written as a single JSON document

#### Scenario: JSON by default in a terminal
- **WHEN** a command runs with standard output attached to a terminal and no output option
- **THEN** the result is written as a single JSON document

#### Scenario: Pretty output for humans
- **WHEN** a command runs with `--pretty`
- **THEN** the result is written as human-readable text, using a table for collections

#### Scenario: Conflicting output options
- **WHEN** a command runs with `--pretty --output json`
- **THEN** the command fails with a usage error that names both options

#### Scenario: Unknown mode
- **WHEN** a command runs with `--output yaml`
- **THEN** the command fails with a usage error that lists the supported modes

#### Scenario: Completion defaults to raw script on stdout with JSON errors on stderr
- **WHEN** `capacities completion bash` succeeds without an output option, and when `capacities completion tcsh` fails without an output option
- **THEN** the succeeding run writes the raw bash completion script to standard output
- **AND** the failing run leaves standard output empty and writes the JSON error envelope to standard error

#### Scenario: Completion honors explicit --json mode
- **WHEN** `capacities completion bash --json`, `capacities completion bash --output json`, or `capacities completion bash --output ndjson` runs
- **THEN** standard output parses as a single JSON object with `shell` and `script` fields
