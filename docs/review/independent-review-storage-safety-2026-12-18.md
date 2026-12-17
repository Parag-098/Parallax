# Independent review of storage safety

Review identified publication and directory replacement races in manual task storage. The corrections bind Linux reads and writes to verified directory handles, preserve no-clobber publication, and verify the published record against the original handle. Checkpoint links and boundary uniqueness are validated before maintenance.

Garbage collection now pins private Linux directories, stages removals before verifying their identities and content, and rejects writable or untrusted ancestors. Confirmed mutations on other platforms currently fail closed. Interrupted stages and linked publication pairs can require manual inspection. The documented limitations include processes running with the same user privileges.

The final reviewer approved the corrected changes within that threat model. Focused Windows and WSL tests cover platform refusal, directory replacement, interrupted publication and preservation of linked records.
