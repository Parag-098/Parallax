# Independent Review

- Change/PR: Internal causal change minimizer
- Reviewer: Independent review agent
- Review date: 2026-12-15
- Scope inspected: `src/core/causalMinimizer.ts`, `test/causalMinimizer.test.ts`, and the internal minimization design and isolation boundaries in `docs/features/causal-rewind.md`.
- Validation performed: `npx tsc -p tsconfig.test.json` passed. `npx mocha out/test/causalMinimizer.test.js --timeout 10000 --exit` passed with 8 tests. An independent Node reproduction confirmed the unstable-outcome correction.

## Findings

### [MEDIUM] Contradictory observations could be forgotten — resolved

- File/line: `src/core/causalMinimizer.ts`, `evaluate` and the partition search.
- Evidence: With units `a,b`, a passing empty set, a failing full set, and `a` returning pass, target-failure, pass, pass, the original implementation returned `one-minimal` after observing the contradictory first pair.
- Impact: A known flaky candidate could be treated as a confirmed passing removal, undermining the minimality claim.
- Recommended correction: Stop on observed disagreement and retain inconclusive candidate outcomes. The updated implementation stops with `unstable` and the regression test covers the case. The independent reproduction now returns `inconclusive` with `unstable`.

## Questions

- None outstanding for the internal algorithm. The caller must provide an isolated oracle with hard per-run limits and a reliable selected-failure classifier before any execution workflow is enabled.

## What was not verified

- No actual experiment provider, isolation boundary, structured test-result adapter, or process cleanup was exercised. This component has no file or process access.
- The full suite and live Extension Host were not rerun for this review.
- Two matching observations cannot establish determinism under arbitrary environment drift. Cached evidence and the final fresh reproduction provide bounded observations under the caller's stated experiment model.

## Verdict

- APPROVE WITH NON-BLOCKING FOLLOW-UPS

## Rationale

The algorithm preserves input order, checks the baseline and full set, and tests individual removals before claiming 1-minimality. Different failures cannot prove a passing removal. The call budget, cooperative deadline, and cancellation stop the search conservatively. Nonmonotonic outcomes can produce a 1-minimal set without establishing a globally smallest set. The resolved disagreement issue and the oracle's isolation obligations remain explicit in the design.
