# Independent review of portable causal reports

The reviewer identified cross-platform path visibility and investigation-provenance gaps. The archive now uses the same path visibility checks as file-history archives, replays all four verification links, and recomputes the change identities, investigation fingerprint and whole-file plan.

Regression tests reject relabeled runs and altered before-link sequences. Text-hunk plans are omitted because their individual identities are not recomputed by the synchronous archive reader. The reviewer approved the corrected implementation with no remaining material findings.
