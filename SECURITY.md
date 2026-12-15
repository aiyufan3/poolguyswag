# Security Policy

## Supported versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | Yes       |

## Reporting a vulnerability

Please use the private **Report a vulnerability** advisory form on the
repository's **Security** tab on GitHub.

- Do not open a public issue containing vulnerability details.
- If the form is unavailable, open an issue asking for a private channel,
  without including any details.

## Scope

Reports in these areas are especially welcome:

- Probe handling of the DeepSeek API key
- Process spawning in `exec`
- Masking of secrets in output
- Config parsing
- Terminal output (for example escape sequence injection)

## Design summary

- pgs runs locally and has no telemetry.
- The only network call pgs makes itself is the DeepSeek balance request, and
  only when the key is set. Redirects are refused.
- `exec` is a dry run by default. With `--yes`, the command is spawned without
  a shell.
- Reset credits are never redeemed.
- Masking of secrets is best effort. Please review output before sharing it.

## Response expectations

This project is maintained by volunteers on a best-effort basis. There is no
SLA and no bug bounty. Thank you for helping keep pgs safe.
