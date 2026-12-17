# Security Policy

## Supported versions

Security fixes are prepared against the current default branch. The project does not yet publish a formal support window for prior Marketplace releases.

## Reporting a vulnerability

Please do not disclose an exploitable vulnerability in a public issue. Use GitHub's **Report a vulnerability** / private vulnerability reporting flow for this repository when available. If that feature is unavailable, contact the repository maintainer privately through the contact method listed on the maintainer's GitHub profile. Do not include credentials, private history stores, or customer source code in a report.

## Security boundaries

Parallax stores local development history under VS Code extension storage. Exclusions reduce what is recorded but cannot guarantee secrets are never captured. Restore uses anchored operations on Linux and local Windows NTFS, with residual same-user filesystem risks documented in ADR 0009. Recorded commands are never automatically executed. Causal experiments require explicit approval and supported isolation. See `KNOWN_LIMITATIONS.md` and `ARCHITECTURE.md` for the current boundary.
