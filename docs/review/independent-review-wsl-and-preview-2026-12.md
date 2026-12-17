# Remote WSL and restore preview review

An independent read-only review examined the WSL URI and Git recording changes
and the single-file restore preview change.

The review identified a possible mixed-distribution authority mismatch. The
recording helper now requires the WSL URI authority to match the Linux host's
`WSL_DISTRO_NAME`. Missing and mismatched names fail closed. Tests cover the
matching and rejected cases. The reviewer confirmed the correction.

The review also confirmed that single-file previews and post-confirmation checks
use the bounded restore reader. Static symlink targets and ancestors resolving
outside the workspace are rejected. The shared path-based reader retains a
time-of-check/time-of-use risk if a hostile process swaps an ancestor during a
read. No additional high or critical finding was reported in this scope.
