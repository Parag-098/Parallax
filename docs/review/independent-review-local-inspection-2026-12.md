# Independent review of local inspection additions

The reviewer found that the historical-content byte limit was lost in the worker and that an ambiguous root-shaped origin could be followed through a rename. The worker now passes the requested limit to the bounded content read, the host checks the returned UTF-8 byte count, and the replay applies the root-shaped guard to every path. Regression tests cover the 64 KiB boundary and the ambiguous rename. The reviewer approved the targeted fixes.

The reviewer also identified start-time ordering for overlapping passing verification runs. The shared selector now uses completion time and deterministic tie breaks, with a regression for both input orders. The correction was approved.

Read-only experiment inspection was approved after review of bounded catalog reads, workspace filtering, cancellation and output projection. It checks stored metadata and ownership markers without rehashing the working copy. CLI and MCP tests verify the same response and unchanged storage.

These were read-only source reviews. Test execution results are recorded in [TEST_MATRIX.md](../../TEST_MATRIX.md).

The experiment archive management review found that a fixed staging filename could block later operations after an interruption, and that confirmation did not bind the ownership token. The command now uses an exclusive random staging filename and binds the verified token and container identity. It rechecks the binding under the catalog lock. Tests cover replacement ownership and an abandoned staging file. The targeted correction was approved.
