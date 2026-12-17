# Security Policy

## Supported versions

Security fixes are prepared against the current default branch. The project does not yet publish a formal support window for prior Marketplace releases.

## Reporting a vulnerability

Please do not disclose an exploitable vulnerability in a public issue. Use GitHub's **Report a vulnerability** / private vulnerability reporting flow for this repository when available. If that feature is unavailable, contact the repository maintainer privately through the contact method listed on the maintainer's GitHub profile. Do not include credentials, private history stores, or customer source code in a report.

## Security boundaries

Parallax stores local development history under VS Code extension storage. Exclusions reduce what is recorded but cannot guarantee secrets are never captured. Restore still has a documented local path-based TOCTOU race. The extension does not currently run recorded commands or provide Causal Rewind experiments. See `KNOWN_LIMITATIONS.md` and `ARCHITECTURE.md` for the current boundary.
