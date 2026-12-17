# Windows storage maintenance

An independent review requested changes after finding unpinned lease operations, a created-directory identity recapture race, and missing ACL validation on native mutation paths. The final implementation propagates created identities, guards the store and sidecar directories before lease operations, and checks ownership and ACLs on every native mutation path. The reviewer approved the revised scope for a separate-user threat model.

The Windows controller accepts local fixed NTFS volumes only. It rejects untrusted namespace permissions and uses handle-relative publication and verified deletion. Same-user or administrator compromise and pre-existing privileged handles remain outside the ACL threat model. Focused Windows tests cover private operations and unsafe ancestry, and Linux tests cover the existing descriptor-based path.
