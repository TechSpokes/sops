# Recovering an external write

Recovery profile for [issue 6](https://github.com/TechSpokes/sops/issues/6). The [reference transition](../tools/recovery.mjs) handles one logical write. The host supplies ordered observations, including stable execution and effect identities. A claim allocates an attempt and records a distinct delivery ID. The attempt counter never replaces the logical effect identity.

| Before | Event | After | Dispatch |
| --- | --- | --- | --- |
| Pending | Successful conditional claim | Claimed | One envelope, only after commit |
| Claimed | Interrupted or lost response | Uncertain | None |
| Claimed or uncertain | Confirmed receipt | Completed | None |
| Uncertain | Previous worker fenced and non-execution established | Pending unless cancelled | None until a new claim |
| Pending | Cancel | Cancelled | None |
| Claimed or uncertain | Cancel | Uncertain with cancellation requested | Reconcile only |
| Completed | Same receipt redelivered | Completed, version unchanged | None |

A store must atomically compare the expected version and commit the transition for that execution and effect. Discard proposed deliveries on conflict. Never send a replayed transition's effects. Pending work lives in the snapshot. A restart after a successful claim can mean either a crash before sending or a crash after a successful remote write. Both require reconciliation. A timeout, expired lease or missing receipt alone cannot authorize a second write. If the host cannot establish an outcome, leave the effect uncertain.

The [tests](../test/recovery.test.mjs) serialize snapshots and simulate two claimants using the same version. Run `node --test test/recovery.test.mjs` after installing the locked dependencies. The in-memory store demonstrates a conditional commit contract. It provides no production durability, fencing service or network delivery guarantee.

## Cancellation and parallel joins

The versioned commit orders cancellation against a claim. A cancellation that wins prevents delivery. If the claim wins, retain the cancellation request while reconciling. A later receipt records the completed effect without erasing cancellation intent. A fenced worker proven not to have started leaves a cancelled run terminal. Repeated cancellation is a no-op. No remote rollback is implied.

The [join transition](../tools/recovery-boundaries.mjs) freezes unique member keys for an execution and join occurrence. The host must give each loop occurrence a distinct join ID. Each accepted key has one immutable receipt. Identical redelivery changes nothing. Reject unknown keys and conflicting receipts. The last arrival and the pending continuation are one state change. Empty membership starts with a pending continuation. The execution and join ID determine a stable effect identity in the host's reserved join namespace.

Claim that continuation in a separate conditional commit using the outer snapshot version. A losing writer reloads before retrying. Never enqueue work as a side effect of counting arrivals. Cancelling an incomplete join prevents completion. Once a continuation exists its claim follows the external write rules above.

## Publishing approved revisions

1. Retain the current published descriptor. Stage immutable bytes under a higher revision and record the SHA-256 digest of those exact bytes. Keep the revision high-water mark with the artifact across restarts. Serialize writers to the same artifact using the same version guard across executions.
2. The host authenticates the reviewer and supplies a decision ID. Bind the decision to execution, artifact, revision and digest. A new stage clears approval even for identical bytes.
3. Before publishing, verify the candidate, decision and bytes. Atomically replace the visible descriptor and retain the approving identity. A failed comparison leaves the prior publication visible. Cancellation clears staged work without removing a published revision.

Artifact storage, authorization, retention and garbage collection are host responsibilities. The adapter must keep immutable bytes available before exposing a pointer. The model stores descriptors, not blobs. An external publishing API requires its own effect and reconciliation protocol.

## Reproducible evidence

Run `node --test test/recovery.test.mjs test/recovery-boundaries.test.mjs test/crash.test.mjs` on Node.js 24. [Boundary cases](../test/recovery-boundaries.test.mjs) cover all 120 five-member orders with duplicates and JSON restart after each arrival. [Process tests](../test/crash.test.mjs) start a worker with a temporary SQLite transaction and exit without closing the connection.

| Interruption | Expected result after reopening |
| --- | --- |
| Claim before commit | Pending, no delivery |
| Claim committed before send or after simulated send | Claimed in either case, no blind retry |
| Last arrival before or after commit | Replay creates or observes the same single pending continuation |
| Publication before or after commit | Entire old or entire new snapshot |

SQLite is a test adapter. Process exit does not simulate power loss, distributed consensus, live network delivery or a production fencing service. Implementations need independent evidence for their storage guarantees.
