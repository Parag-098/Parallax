# Nested historical TypeScript projects

An independent source review identified a high-severity alias fallback issue when candidates outside the selected project were removed before resolution. The implementation now keeps all recorded source paths visible to the resolver and rejects resolved modules outside the selected project before passing them to the compiler host. A regression reproduces the original fallback case and verifies that no witness is returned. The reviewer rechecked the fix successfully.

The focused TypeScript project, resolution, binding and lineage suites passed with 41 tests. Cross-project imports, inheritance and project references remain outside the supported analysis.
