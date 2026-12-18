# Feature: Smart Checkpoints and Productivity

- Status: Partial. Verified suggestions, opt-in automatic triggers, session summaries and bounded daily summaries are implemented. Cross-session comparisons and bounded dependency, configuration and migration history are available.

## Problem

Manual checkpoints may miss useful transitions, while noisy automatic checkpoints can consume storage and imply more certainty than the capture supports.

## Goals

- Offer optional local heuristics for checkpoint suggestions at meaningful observed transitions.
- Summarize only recorded events and linked verification evidence.
- Keep users in control of creation and retention.

## Non-goals

- Claiming uninterrupted focus/productivity measurement or inferring user intent.
- Creating checkpoints from unsupported or excluded files as if complete.
- Sending activity to remote services.

## User workflow

The user enables a suggestion rule, reviews the proposed checkpoint name/reason/coverage, and accepts or dismisses it. Summaries link to the exact session events and say when evidence is incomplete.

## Data and integration changes

Suggestions are transient until accepted. Accepted checkpoints use existing checkpoint schema; any annotation is versioned separately and references a session/sequence.

## Privacy and security

Heuristics use local timestamps, event kinds, paths already recorded, and verification outcomes; no source text leaves the machine. Provide disable and retention controls.

## Failure behavior

Incomplete history prevents “complete state” wording. Failed snapshot writes leave no accepted checkpoint and surface an error. Duplicate suggestions are coalesced deterministically.

## Acceptance criteria

- [ ] Suggestions can be disabled and do not alter history before acceptance.
- [ ] Accepted checkpoints remain readable by existing timeline/reconstruction.
- [ ] Every generated summary is evidence-linked and identifies omitted/unsupported activity.
- [ ] Retention and storage bounds remain enforced.

## Test strategy

Test duplicate triggers, partial/incomplete capture, snapshot errors, retention, and existing checkpoint compatibility. Manually assess whether wording overstates user intent.

## Rollout and compatibility

Existing checkpoints are unchanged. Suggestions are disabled by default until measured for usefulness and storage impact.

## Verified endpoint suggestions

Enable the machine setting `parallax.suggestVerifiedCheckpoints` to receive a prompt after a passing verification whose complete start and end manifests match and whose endpoint was linked to the active recording session. The prompt names the profile and history sequence. Accepting creates a checkpoint at that sequence; dismissing it changes no history. Repeated suggestions for the same endpoint and profile are coalesced in memory, with a bounded cache. Stopping recording, changing workspace or disabling the setting before acceptance cancels creation.

The checkpoint uses the existing snapshot and checkpoint formats. If the snapshot fails, no checkpoint is created. If the checkpoint is saved but the timeline event fails, the user is warned that the checkpoint remains saved. Suggestions do not establish that every file or activity was captured. Tests cover eligibility, opt in and prompt coalescing; interactive acceptance still needs manual verification.

## Automatic triggers and summaries

The machine-scoped `parallax.automaticCheckpointTriggers` setting defaults to an empty list. Supported values are `before-recovery`, `after-recovery`, `before-experiment`, `interval`, `after-verification`, `after-dependency-change`, `after-configuration-change` and `after-migration-change`. Selected triggers save a checkpoint of the recorded sequence. Interval checkpoints require observed file activity since the previous automatic checkpoint and use `parallax.checkpointIntervalMinutes` (5 to 1,440 minutes). A failed pre-operation checkpoint stops the operation. A failed post-recovery checkpoint is reported after recovery.

An automatic verification checkpoint requires a passing result with exact, complete endpoint evidence linked to the active recording session. It uses the linked endpoint sequence. When both automatic verification checkpoints and suggestions are enabled, the automatic policy takes precedence.

File transition triggers classify recorded creates, modifications, deletions and renames using the same path rules as configuration history. A rename can match both paths and uses the first enabled category in migration, dependency, configuration order. Each category is coalesced for one minute per session. Backup saves do not trigger checkpoints. These checkpoints follow the recorded mutation and do not establish that all related files were captured. A failed snapshot leaves the observed event intact and allows a subsequent attempt. If the checkpoint was saved but its timeline event failed, the warning identifies the saved checkpoint.

## Historical bookmarks

While recording, select a visible file event and choose **Bookmark this point**. Enter a short name to save a checkpoint at that event's sequence. The host verifies the event identity and its visible origin using the current exclusions. Bookmarks currently require a complete provenance prefix within the first 5,000 events. They appear in the session's checkpoint list. A bookmark in an older session has no event added to that closed session.

**Browse all checkpoints** opens a session-scoped picker with pages of up to
100 checkpoints. Next and previous navigate without retaining the entire
catalog. Selecting a checkpoint uses the existing validated checkpoint jump
and file browser. An incomplete or changing catalog requires a retry.

Names are stored locally and checked for likely credentials. Cancelling the name prompt changes no history. A full checkpoint is refused when its reconstructed paths include currently excluded files. Snapshot validation checks the active policy between content reads and before publication. A failed snapshot prevents checkpoint creation. A saved checkpoint whose timeline event fails is reported with its identifier.

**Parallax: Summarize Development Session** reports recorded counts and linked verification observations. **Parallax: Summarize Development Day** scans up to 200 sessions and 5,000 events for a local calendar day, reports incomplete coverage and offers navigation to up to 100 recent observations. Verification counts use the run start date. Counts describe observed activity and do not estimate productivity.

## Open questions

- Which local transition rules are useful without interpreting source code or intent?
- Should checkpoint suggestions be automatic, or only surfaced after verification?
