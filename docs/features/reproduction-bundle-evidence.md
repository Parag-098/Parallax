# Reproduction bundle evidence

Version 1 bundles remain readable and are produced for file-only selections. Version 2 adds explicitly selected verification run summaries and user-authored reproduction instructions. Neither commands, arguments, environment values, output, manifests nor profile fingerprints are exported as verification evidence.

The CLI selection file may be an array of file versions as before, or an object containing `versions` and `evidence`. The evidence object accepts `verificationRunIds` and `instructions` arrays. Up to 20 runs and 20 instructions are allowed. Each instruction is a single line of at most 500 characters. Likely credentials, path separators, control characters and shell metacharacters are rejected. Instructions are reviewed prose and are never executed. Detection is heuristic, so review the preview before confirming export.

~~~json
{
  "versions": [{"sessionId": "session-id", "sequence": 12, "path": "src/example.ts"}],
  "evidence": {
    "verificationRunIds": [],
    "instructions": ["Open the selected workspace", "Run the reviewed unit test profile"]
  }
}
~~~

Selected runs must exist in the selected workspace. The preview and bundle include only run ID, profile ID, observation times, result and status. A historical passing result does not establish the current workspace state. The report includes the selected summaries and instructions. Import validates the same schema and never executes instructions.

Version 3 optionally adds `taskRunIds` to the evidence selection. Each selected
task must have a completed run explicitly linked to a session represented by
the selected files. The bundle contains only its ID, session ID, fixed task
category, start/end times and outcome. It excludes command text, task names,
arguments, exit codes, output and environment. Unlinked, incomplete, foreign
and duplicate runs are refused. The preview, CLI inspection and editable report
show the selected summaries. The CLI uses the same structured selection object
and digest confirmation. Versions 1 and 2 remain readable and are still
produced when no task runs are selected.
