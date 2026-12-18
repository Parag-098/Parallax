# Dependency policy review

The session risk review can check explicitly prohibited npm package names in
recorded package.json dependency sections and canonical Python names in
`requirements.txt` or `requirements-<name>.txt`. The machine-scoped
`riskSignals.prohibitedNpmPackages` and `riskSignals.prohibitedPythonPackages`
lists default to empty. Python names use lowercase PEP 503 normalization, such
as `my-package` for `My_Package`. The advisory checks additions and changed declarations against the
previous recorded content, including development, optional and peer
dependencies. Python supports simple named requirements, extras and version
comparisons. Includes, URLs, editable installs, environment markers and other
unsupported lines make coverage incomplete. A first-observed manifest is compared with an empty declaration
set. Coverage remains incomplete unless an earlier deletion or rename established
absence, because the original inventory may have excluded the path.

Only visible, verified text references are read. Missing prior content,
malformed manifests and exhausted read limits leave coverage incomplete.
Results contain event references and paths, and omit version strings and
source text. The check does not resolve transitive dependencies, evaluate
version ranges, or determine whether a package is malicious. Existing history
and schemas remain unchanged.

Acceptance covers additions, changed declarations, removals, scoped names,
unavailable content, malformed input, exclusions and bounded cancellation.
