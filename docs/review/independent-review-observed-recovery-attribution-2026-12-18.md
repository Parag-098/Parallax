# Independent review of observed recovery attribution

The reviewer found that a single-file restore could record a recovery marker for an unchanged endpoint. The restore now returns before writing or recording when the current and target hashes match. Other reviewed recovery paths mark only completed changes.

The archive reader accepts the optional marker only on supported file operations. Focused tests cover attribution, malformed markers and archive round trips. The marker describes a recorded Parallax operation and does not authenticate an external author.
