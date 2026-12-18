# Independent review of Windows restore cleanup

The reviewer approved the bounded retry for deleting an already-pinned backup directory. Only native errors 145 and 32 are retried, at most 20 times with 50 ms between attempts. Publication and child deletion are never repeated. Exhaustion retains the existing recovery-required behavior.

The controller reports allowlisted recovery phases and numeric native errors. The host validates the response format. The reviewer inspected source and did not rerun Windows tests.
