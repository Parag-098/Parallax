# Independent Review

- Change/PR: Historical impact references and Get Started wiring
- Reviewer: Independent agent
- Review date: 2026-12-17
- Scope inspected: `impactReferences.ts`, impact worker and host integration, historical access and bounded reads, onboarding command and package inclusion
- Validation performed: Read source and relevant feature specification. Ran isolated Node examples against compiled impact analysis and reference resolution.

## Findings

### [MEDIUM] Shorthand property references are omitted
- File/line: `src/core/impactReferences.ts` lines 78–85
- Evidence: With `core.ts` exporting `run` and `use.ts` containing `import {run} from './core'; export const obj={run};`, reference resolution returns `bounded` with no entries. An imported alias used as `{r}` behaves the same way. The property name is classified as a declaration before the value symbol can be checked.
- Impact: A real reference disappears while the result reports bounded coverage.
- Recommended correction: Resolve shorthand value symbols with `checker.getShorthandAssignmentValueSymbol` and test direct and aliased shorthand uses.

### [MEDIUM] CommonJS exports can silently appear unchanged
- File/line: `src/core/changeImpactWorker.ts`, `inspect` export handling
- Evidence: Comparing `module.exports = function run(){return 1}` with `module.exports = function run(){return 2}` in `core.js` returns no changed symbols, `incomplete: false`, and `references.status: bounded`. A `require('./core')` dependent is found.
- Impact: JavaScript users can receive a complete-looking result despite an unsupported export form.
- Recommended correction: Recognize supported CommonJS declarations or mark CommonJS export assignments incomplete. Add a regression test for a changed `module.exports` assignment.

## Questions

- None for the onboarding wiring. The command is registered and contributed, and the bundled guide is included by the current package ignore rules.

## Follow-up

The implementer added shorthand value resolution and regression coverage, and now flags CommonJS export assignments as incomplete with a regression test. An isolated in-memory transpilation confirmed the aliased shorthand case returns its reference. The CommonJS regression test was inspected and was not rerun in this review.

## What was not verified

- Interactive VS Code onboarding, screen reader behavior, and end-to-end navigation were not manually exercised.
- Large or adversarial TypeScript programs were not benchmarked in this review. The worker has a deadline and heap limit, and reference resolution has separate source and node limits.

## Verdict

APPROVE WITH NON-BLOCKING FOLLOW-UPS

## Rationale

The reviewed paths keep historical source in memory and use a virtual, read-only compiler host. The implementer addressed both reported coverage gaps. Run the added regression tests in the full validation suite.
