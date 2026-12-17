# Independent Review

- Change/PR: Portable reproduction bundles and baseline policy revalidation
- Reviewer: Independent review agent
- Review date: 2026-12-15
- Scope inspected: `src/core/reproductionBundle.ts`, `src/bundle.ts`, `src/core/inspectionReconstruction.ts`, local inspection and historical worker integration, baseline attempts and `beginSession`, related tests and feature documentation.
- Validation performed: `npx tsc -p tsconfig.test.json` passed. `npx mocha out/test/reproductionBundle.test.js out/test/baselineAttempts.test.js out/test/localInspection.test.js --timeout 20000 --exit` passed with 17 tests. Reviewed the final prefix fix and regression in source.

## Findings

No unresolved findings.

The review identified and rechecked the following corrections.

- **Medium, resolved** — Output could target the history directory. Publication now rejects destinations within the selected history root and uses an exclusive temporary file and a hard link to avoid overwriting an existing destination.
- **Medium, resolved** — Source-bearing temporary files had overly broad default permissions. Publication requests mode 0600 and the POSIX test checks the resulting mode.
- **Medium, resolved** — Policy could change while a bundle was prepared. Export and staged import reread the policy before publication. A subsequent change can still race the filesystem operation, as documented.
- **Medium, resolved** — A selected visible path could carry content from an excluded rename endpoint. Inspection replays the original event prefix, uses only the initial baseline snapshot, and drops content crossing excluded endpoints. Tests cover later snapshots and missing prefixes.
- **Medium, resolved** — A root-shaped path could bypass a relative exclusion in a crafted bundle when no roots were configured. Bundle validation now rejects the ambiguous prefix, matching local inspection, with a crafted-entry regression.

## Questions

- None outstanding for this slice.

## What was not verified

- No independent full-suite or VS Code host run was performed for this review. The focused tests ran on the current Windows host, so the POSIX permission assertion was not exercised here.
- Hostile concurrent filesystem changes after path or policy validation were not tested. Publication relies on the destination directory's access controls. Digests establish byte integrity and confirmation, and provide no sender authentication.
- Provenance cannot identify content copied outside the recorded event stream. Retained histories without their original prefix can be unavailable for inspection even when later snapshots support extension reconstruction.

## Verdict

- APPROVE WITH NON-BLOCKING FOLLOW-UPS

## Rationale

The bundle is bounded, canonical and content-verified. Export and staging require the reviewed digest, create a new file, and protect the selected history directory. The baseline retry helper has a fixed three-attempt limit and propagates errors. Baseline capture revalidates workspace and policy during scanning and before each content write. The documented filesystem and provenance limits remain relevant to operators.
