<p align="left">
  <a href="https://capacities.io/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/devmarkpro/capacities-cli/main/docs/assets/capacities-word-logo-white.png">
      <img src="https://raw.githubusercontent.com/devmarkpro/capacities-cli/main/docs/assets/capacities-word-logo-black.png" alt="Capacities" height="32">
    </picture>
  </a>
</p>

# capacities-cli

Command line interface for the [Capacities](https://capacities.io/) public HTTP API.
It outputs compact JSON by default for AI agents and scripts, and readable tables with `--pretty` for interactive use.
Request and response shapes come from the official `@capacities/api` SDK, matching the [Capacities Developer Portal](https://developers.capacities.io/) and [API Reference](https://developers.capacities.io/api/reference/).

> **Community project (not official):** `capacities-cli` is an independent community tool and is not affiliated with, endorsed by, or maintained by Capacities. The Capacities name and logo belong to Capacities.

## Install

```bash
npm install -g @devmarkpro/capacities-cli
capacities --version
```

You can also run it without installing globally:

```bash
npx @devmarkpro/capacities-cli --version
bunx @devmarkpro/capacities-cli --version
```

For standalone binaries, supported platforms, uninstallation, and signing notes, see [Releases](https://github.com/devmarkpro/capacities-cli/blob/main/docs/releases.md).

## Authenticate

Generate an API token (`cap-api-...`) in Capacities, then either export it or store it in your OS keychain:

```bash
# Environment variable (works everywhere, including CI and headless agents)
export CAPACITIES_API_TOKEN="cap-api-..."

# Or save it in the OS keychain
capacities auth login --pretty
capacities auth status --pretty
```

## Usage

```bash
# Inspect the active space and its structures
capacities space get --pretty
capacities space structures --pretty

# Search and read objects
capacities objects search "meeting notes" --pretty
capacities object get <id> --pretty

# Append Markdown to today's daily note
capacities blocks daily-note-append --markdown "Quick note from the terminal"

# Inspect all commands and schemas offline (for agents)
capacities schema
capacities doctor --pretty
```

Pass `--fields id,title` to project specific fields, or alias `cap='capacities --pretty'` in your interactive shell so scripts and agents still receive JSON.

### Command groups

- `auth`: `login`, `logout`, `status`
- `space`: `get`, `structures`
- `object`: `get`, `create`, `update`, `delete`, `create-url`, and `markdown get | create | update`
- `objects`: `search`, `structure`, `tag`, `collection`, `time`
- `blocks`: `append`, `daily-note-append`, `update`, `delete`
- `media`: `upload`, `abort`
- `schema`, `doctor`, `completion`, `version`

## Documentation

- [Agent usage, output modes, and exit codes](https://github.com/devmarkpro/capacities-cli/blob/main/docs/agents.md)
- [Releases, standalone binaries, and platform notes](https://github.com/devmarkpro/capacities-cli/blob/main/docs/releases.md)
- [Contributing and building from source](https://github.com/devmarkpro/capacities-cli/blob/main/CONTRIBUTING.md)
- [Specifications](https://github.com/devmarkpro/capacities-cli/tree/main/openspec/specs)
- [MIT License](https://github.com/devmarkpro/capacities-cli/blob/main/LICENSE)
