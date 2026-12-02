# authentication Specification

## Purpose
Defines where the CLI gets the Capacities API token and how a user stores, checks and removes it, so agents can authenticate headlessly on every platform and humans do not have to export the token in every shell.

## Requirements

### Requirement: Token sources and precedence
The CLI SHALL resolve the API token from the `CAPACITIES_API_TOKEN` environment variable when it is set to a non-empty value, and otherwise from the OS keychain.
The environment variable SHALL work on every supported platform, whether or not a keychain is available.

#### Scenario: Environment variable wins
- **WHEN** `CAPACITIES_API_TOKEN` is set and a different token is stored in the keychain
- **THEN** API requests use the token from `CAPACITIES_API_TOKEN`

#### Scenario: Keychain fallback
- **WHEN** `CAPACITIES_API_TOKEN` is unset and a token is stored in the keychain
- **THEN** API requests use the stored token

#### Scenario: No token
- **WHEN** neither source provides a token and a command needs the API
- **THEN** the command fails with `auth_required` and exit code 3 before any request is sent

### Requirement: Tokens are never passed as arguments
The CLI SHALL NOT accept the token as a command-line argument or option, because arguments are visible in process listings and shell history.

#### Scenario: No token flag
- **WHEN** a command runs with `--token cap-api-abc`
- **THEN** the command fails with a usage error and the hint points to `CAPACITIES_API_TOKEN` and `capacities auth login`

### Requirement: Keychain storage where available
The CLI SHALL store tokens only in the OS keychain: the macOS Keychain, the Windows Credential Manager, or a Secret Service provider on Linux.
The CLI SHALL NOT write a token to a plain-text file.
When no keychain is available, commands that need to store a token SHALL fail with `keychain_unavailable` and a hint to use `CAPACITIES_API_TOKEN`, and commands that only read a token SHALL fall back to the environment variable without failing.

#### Scenario: Linux without Secret Service
- **WHEN** `capacities auth login` runs on a system with no keychain available
- **THEN** it fails with `keychain_unavailable` and the hint names `CAPACITIES_API_TOKEN`

#### Scenario: Headless read with env var
- **WHEN** `capacities space get` runs with `CAPACITIES_API_TOKEN` set on a system with no keychain available
- **THEN** the command succeeds

### Requirement: Login verifies and stores a token
`capacities auth login` SHALL read the token from standard input when standard input is not a terminal, and from a prompt that does not echo the input when it is.
It SHALL verify the token against the Capacities API before storing it, and SHALL report the space the token belongs to.
When `CAPACITIES_API_TOKEN` is set, it SHALL warn that the environment variable takes precedence over the stored token.

#### Scenario: Login from standard input
- **WHEN** `echo "$TOKEN" | capacities auth login --json` runs with a valid token
- **THEN** the token is stored in the keychain
- **AND** the result contains `"changed": true` and the space `id` and `title`

#### Scenario: Invalid token is not stored
- **WHEN** `capacities auth login` receives a token the API rejects
- **THEN** nothing is stored and the command fails with `not_authenticated` and exit code 3

### Requirement: Logout removes the stored token
`capacities auth logout` SHALL remove the stored token from the keychain and report whether anything was removed.
It SHALL succeed when no token is stored.

#### Scenario: Logout with a stored token
- **WHEN** `capacities auth logout --json` runs and a token is stored
- **THEN** the token is removed and the result contains `"changed": true`

#### Scenario: Logout with nothing stored
- **WHEN** `capacities auth logout --json` runs and no token is stored
- **THEN** the command succeeds with `"changed": false`

### Requirement: Status reports the active token source
`capacities auth status` SHALL report which source provides the active token (`env`, `keychain` or `none`) and, after verifying the token against the API, the space it belongs to.
It SHALL fail with exit code 3 when no token is available or the API rejects the token.

#### Scenario: Authenticated through the environment
- **WHEN** `capacities auth status --json` runs with a valid `CAPACITIES_API_TOKEN`
- **THEN** the result contains `"source": "env"` and the space `id` and `title`

#### Scenario: Not authenticated
- **WHEN** `capacities auth status` runs with no token available
- **THEN** the command fails with `auth_required` and exit code 3
