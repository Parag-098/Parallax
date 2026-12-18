# Terminal and debug evidence in development memory

The Add Development Note command offers completed terminal runs and individual
debug boundaries from the selected history session. Schema v7 stores only
workspace-local identifiers. Earlier note schemas remain readable. Terminal
commands, output, debugger configuration and source text are not copied into
notes. A boundary is an observation and does not establish authorship.

The extension, confirmed CLI management and read-only inspection resolve the
reference against the local validated sidecar and matching session. The start
must fall within the session. Missing, foreign, malformed or ambiguous records
make the reference unavailable. Debug termination can follow the session end.
The note view rechecks the reference before displaying evidence.

Portable sidecar archives include these notes only when memory and activity
evidence are explicitly selected. The archive retains completed terminal runs
and the exact referenced debug boundaries with their matching starts. Missing,
invalid or out-of-session evidence causes the corresponding notes to be omitted.
Closed-session deletion includes task, terminal and debug notes
only when their exact references resolve to validated activity in the selected
sessions. Their original notes and sidecars are retained in the private backup
for recovery. Other indirect links remain unsupported for deletion.
