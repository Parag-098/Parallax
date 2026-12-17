# Independent review of anchored workspace restore

The reviewer examined the Linux and Windows anchored restore implementations, journal integration and recovery flow. Initial findings covered unjournaled single-file recovery, empty Windows staging directories, exclusion changes and workspace switches during preview. The implementation was corrected and reviewed again.

The final source review approved the change with no remaining high- or medium-severity findings. The reviewer verified the exclusion and workspace guards, rollback deferral, exclusive journal publication, Linux directory synchronization and native recovery handling. Platform tests were run by the implementation context and are recorded separately in the test matrix.

ADR 0009 documents the remaining same-user Linux filesystem limitations and Windows NTFS scope.
