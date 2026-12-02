# Security Policy

## Reporting a vulnerability

Please do not report security vulnerabilities through public GitHub issues.

Use [GitHub Security Advisories](https://github.com/devmarkpro/capacities-cli/security/advisories/new) on this repository to report a vulnerability privately.
Include a description of the issue, steps to reproduce, and any affected commands or versions.

We will acknowledge your report within 7 days and coordinate a fix before public disclosure.

## Token handling guarantees

`capacities-cli` is designed around these credential safeguards:
- Tokens are read only from `CAPACITIES_API_TOKEN` or the OS keychain (`Bun.secrets`) and are never written to plain-text files.
- Tokens are rejected if passed as CLI flags (such as `--token`).
- Error messages, warnings and dry-run previews redact tokens beyond the public `cap-api-` prefix.
- `CAPACITIES_API_URL` rejects non-HTTPS URLs except `localhost`, `127.0.0.1`, and `[::1]` for local testing.

If you find any bypass to these guarantees, please report it through a private security advisory.
