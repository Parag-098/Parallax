# File-history archive review

The independent reviewer inspected the archive implementation and tests without editing files or running the suite. The review identified an incomplete-import marker that readers could ignore, excessive export accumulation, private names in labels, and unlineaged references on initial events.

The common history store and CLI configuration now reject incomplete imports. Export bounds metadata as sessions are loaded. Archive validation checks event shapes, visible lineage, hashes and current exclusions. Preview includes paths, names and metadata. Label screening checks Unicode filename tokens and trailing punctuation. Import verifies staged content, events, checkpoints and baselines before removing its marker.

The extension entry points require a trusted local workspace with file-based roots. They show previews and require confirmation. Staging checks the current workspace policy and cancellation before publication.

The focused source recheck approved the reported fixes. Automated round-trip and CLI tests were run by the implementation agent. Native dialog interaction and cross-platform acceptance remain open.
