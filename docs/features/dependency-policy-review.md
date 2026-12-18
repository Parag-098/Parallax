# Dependency policy review

The session risk review can check explicitly prohibited npm package names in
recorded package.json dependency sections. The machine-scoped list defaults to
empty. The advisory checks additions and changed declarations against the
previous recorded content, including development, optional and peer
dependencies. A first-observed manifest is compared with an empty declaration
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
