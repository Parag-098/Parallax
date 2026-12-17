# Dependency, configuration and migration history

## Scope

The **Parallax: Review Dependency, Configuration and Migration History** command lists recorded changes to recognized manifests, lockfiles, configuration files and migration paths. It includes the original baseline where available. Results open a read-only historical file or a native diff between adjacent recorded states. A deletion opens the preceding state.

## Boundaries

The scanner examines up to 100 catalog sessions, 25,000 sequence positions and 200 results. Baseline reads are limited to 4 MiB per snapshot and 16 MiB in total. It reports incomplete coverage when catalog, snapshot or result limits are reached. Recognized names and migration directories are a heuristic. The command does not interpret database schemas or infer dependency resolution.

Current exclusions apply to both sides of a rename. The historical reader checks content provenance and integrity when a result is opened. Missing or pruned content cannot be recovered through the command. No file contents are transmitted or modified.

## Verification

`test/configurationHistory.test.ts` covers classification, original baselines, subsequent changes, exclusion of hidden rename origins and cancellation. Interactive navigation remains subject to visual acceptance.
