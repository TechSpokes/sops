# Portable run history

[S8](https://github.com/TechSpokes/sops/issues/31) defines a
[committed stream](../schemas/history/1.0.0.schema.json) per execution.
The immutable header records admission. The host checks execution ID, S2
plan revision, deployment revision and original input digest against an
independent trusted record. The empty stream is version zero. Sequence numbers
start at one and order commits within this run. They are neither delivery
attempts nor a global clock.

## Decisions and observations

Each logical call is identified by step and outer-to-inner source indices
within the pinned execution. Equal inputs still have different item paths.
Reserve a unique stable effect ID and a fresh delivery ID for each attempt.
Use the [S3 envelope](../schemas/execution/1.0.0.schema.json). A trusted
host records claims atomically with pending work before external dispatch.

| Event | Rule |
| --- | --- |
| claimed | Start attempt one or advance by one after a verified fence |
| uncertain | Lost response, interrupted claim or other unknown disposition. Never permits resend |
| fencedNotStarted | Authenticated evidence that the worker was fenced and no effect occurred. Preserve the evidence digest |
| succeeded | Final verified output reference for the current delivery |
| failed | The attempt is over and is not sent again. Has a classification, code and diagnostic payload reference. By itself it says nothing about effects |
| cancelRequested | Stop new work. Cancel pending retries and reconcile outstanding claims |
| returned or terminated | Record final result or failure digest after all effects settle |
| cancelled | Close only after cancellation and reconciliation |

[History 1.1.0](../schemas/history/1.1.0.schema.json) adds optional parts.
Histories at 1.0.0 stay valid and are read by the same tools.

- The event `transition` records an edge the workflow took. It settles no
  effect. See [explaining a run](trace.md).
- `evidence` on `succeeded` or `failed` is the digest of the status report that
  settled an uncertain write. See [safe writes](writes.md#reconcile-operation).
- `child` in a delivery and `parent` in the header link the runs of a
  [child workflow](children.md). `parent` is part of the trusted admission.
- The event `migrated` moves an open run to another plan, to another
  deployment or to both. See [moving a running execution](migration.md).
  A move of the deployment alone came later in this draft and did not
  change the history version. A reader from before it refuses a `migrated`
  event whose `from` and `to` are equal.

Only a declared failure with a matching contract code and validated payload
may follow an authored business error edge. Refusal, invalid output, transient
and permanent faults describe provider or host outcomes. A transient label
alone never authorizes another delivery. If execution is unknown, record
uncertainty even when the response was invalid. A late confirmation settles
an uncertain claim without revoking cancellation. A new logical run is
required to regenerate a settled result.

For plans from 1.2.0 the declared effects say when execution is known and
what follows. A complete answer that cannot be used proves that the call was
executed, and an operation that only reads is never left uncertain. See
[what an answer proves](engine.md#what-an-answer-proves).

Use `appendReceipt` to deduplicate by delivery and complete outcome before
an atomic compare-and-append. It returns a proposed history and a change flag.
Reject conflicting receipts. A second settlement or redundant
transition in the committed journal is invalid. No event follows a terminal
commit. Independent disjoint effects may finish in either order. Assemble by
source index, never arrival order.

## Cancel a run that waits

A run with an open wait or approval ends when it is cancelled, not at the
deadline of that request.

1. After `cancelRequested` the host closes each open wait and approval with
   `fencedNotStarted` on its delivery. The evidence is the digest of the
   host's record that it closed the request. The form of that record is the
   host's own: a replay requires the digest and reads no record. A closed
   attempt takes no signal or decision, and the request is not claimed
   again.
2. The host then closes the run with `cancelled`. A run is never closed
   while a wait or approval is still claimed.
3. A signal or decision that is recorded before the fence still settles its
   step, also when it arrives after the request. The cancellation then
   overtakes the edge of that step, [as in a trace](trace.md#entries). The
   step has no entry and the workflow does not go on.

A claimed call is different. It is reconciled before the run is closed, see
[recovery](recovery.md). The `cancelledWaits` vectors in
[children.json](../conformance/children.json) hold each order of events for
a wait and for an approval of a 1.2.0 plan, and the two that are refused.

## Replay and trust

[Replay](../tools/history.mjs) folds the complete prefix through the S3
write reducer, validates every projected checkpoint and discards all delivery
proposals. Each checkpoint has its own transition version. The history
version counts all commits, including run cancellation and termination.
The latest event per occurrence is retained in first-claim order. Use the
checkpoint phase to determine whether that occurrence remains unresolved.

The journal checks delivery semantics. The host separately authenticates
commits, verifies fence evidence, checks graph reachability and recomputes
terminal bindings against the pinned plan. Prefixes are valid by design.
Supply the independently stored `headVersion` alongside admission fields to
reject truncated or extended streams. Never use an untrusted
stream as a source of retry or publication authority.

For [1.1 workflows](advanced.md), supply the authenticated compiled plan
as the final argument to both `replayHistory` and `appendReceipt`. Its digest
must match the admitted revision. A stopping failure and a verified fence
on a sibling in the same join derive an S3 cancel transition on that pending
occurrence in the commit of the second observation. This adds no journal
event and leaves the run's cancellation flag clear. Never infer a stopped
join from the step name alone. Without a plan the original fold still
rejects terminal commits with pending checkpoints.

Pin exact bytes with SHA-256. Store payloads, evidence and optional provenance
separately under access and retention controls. Verify their hashes before
use. Optional usage counts are nonnegative safe integers in the units defined
by the pinned provider. Missing usage means unknown. Exclude credentials,
raw inputs and diagnostic text from journal metadata. Digests do not provide
confidentiality or authentication.

The [sequential example](../examples/history.json) uses synthetic digest
placeholders. Run `node --test test/history*.test.mjs` for every prefix,
reversed nested completions, late receipts, cancellation, stale retries,
correlation conflicts, typed faults and terminal invariants.
