# Execution history draft

[S8](https://github.com/TechSpokes/sops/issues/31) begins with a
[committed event stream](../schemas/history/1.0.0.schema.json) for one run.
Trusted admission supplies the execution ID, S2 plan revision, deployment
revision and input digest. Payloads live separately. Sequence numbers describe
commit order within this stream, independent of clocks or other runs.

Every event carries the S3 delivery identity. The initial subset covers one
attempt per step and ordered item path. Claims reserve distinct delivery and
effect IDs. An uncertain claim may still receive a correlated confirmation.
A committed success or typed failure references immutable result bytes.
Deduplicate identical receipts before appending. A second settlement in the
journal is invalid.

[Replay](../tools/history.mjs) returns the latest observations in first-claim
order with their item paths. It never schedules work. After restart reconcile
unresolved claims before considering any retry. The fold alone cannot prove
graph reachability, authenticate a journal, or authorize a new attempt.
Retry fencing, cancellation, terminal run decisions and further outcome
classes remain outside this initial subset.

Run `node --test test/history.test.mjs`.
