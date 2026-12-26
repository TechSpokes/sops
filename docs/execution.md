# Portable recovery protocol

The [checkpoint schema](../schemas/checkpoint/1.0.0.schema.json) describes one
write or publication boundary. Its observation definition carries the same
run and step instance, expected state version and an event. A run pins the
[plan revision](plans.md) before dispatch. Compare the loaded revision with
the trusted plan at admission. A step instance consists of its stable step ID
and ordered outer-to-inner source indices. An empty path denotes a top-level
step. Indices identify inputs independently of completion order.

## Ordering and restart

1. Load a committed checkpoint by run, instance and effect or artifact.
   Reject a different revision, reordered path or version mismatch. Apply
   each observation to that boundary in commit order. Independent boundaries
   need no global wall-clock order.
2. Validate shape and cross-field invariants with the [reader](../tools/checkpoint.mjs).
   Apply the [recovery rules](recovery.md). A claim proposes a
   [delivery](../schemas/execution/1.0.0.schema.json). A retry keeps the
   logical effect but advances attempt and allocates a fresh delivery ID.
3. Atomically compare the version and persist the accepted observation,
   next state and pending effects. Dispatch only a newly committed claim.
   On conflict discard proposals and reload. Replay never dispatches.
   Identical confirmed receipts at the current version are inert. Reject
   stale attempts and conflicting receipts. A version conflict is not a
   successful replay.
4. After an interrupted claim record unknown. Require fencing and proof
   of non-execution before retry. Pending cancellation suppresses dispatch.
   Cancellation after claim still allows a late confirmed receipt.
5. Supply immutable artifact bytes separately on stage and publish.
   Bind the authenticated approval to candidate revision and digest. A newer
   stage invalidates prior approval. Verify bytes before atomic publication.

Run `node --test test/checkpoint.test.mjs test/crash.test.mjs` after installing
locked dependencies. The fixtures adapt the portable write vectors and
restart after each publication event. The checkpoint format assumes trusted
committed history. Validation alone cannot authenticate a snapshot, prove
remote non-execution or provide the storage transaction.
