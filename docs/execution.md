# Execution identity draft

The first [S3](https://github.com/TechSpokes/sops/issues/21) fragment
identifies a claimed delivery. The host pins the revision before dispatch.
Execution, revision, step, outer-to-inner source indices and logical effect
identify the work. An empty path denotes a top-level step. A retry preserves
these fields and advances attempt with a fresh delivery ID.

[Shape checks](../schemas/execution/1.0.0.schema.json) cannot establish that
a revision exists or a retry is authorized. The host must correlate against
the committed snapshot and enforce the [recovery rules](recovery.md).
Event and checkpoint envelopes remain open.
