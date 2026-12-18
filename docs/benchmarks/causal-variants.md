# Synthetic causal search comparison

Build the extension and run `node scripts/benchmark-causal-variants.cjs`.
The script creates a disposable local Git repository with 16 linear changes and
one deterministic culprit. It compares sequential inspection, the production
minimizer using an in-memory oracle, and real `git bisect run` using a synthetic
Node process. It checks that all three identify the same change.

The [Windows sample](causal-variants-windows-2026-12-19.json) recorded 11 manual
checks, 18 minimizer observations and four Git bisect checks. The minimizer
repeats observations and verifies individual removals. Git's elapsed time
includes process startup and checkout. The in-memory checks have no process or
workspace cost, so elapsed times are not comparable to real test execution.
The workload does not cover interacting changes or nonmonotonic histories.
