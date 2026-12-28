# Safe writes

Three optional fields help when an answer is lost or a run is repeated. Two
belong to the contract and use the
[1.1.0 operation format](../schemas/composition/1.1.0.schema.json). The third
belongs to the deployment. Workflows from 1.2.0 can use them.

```json
{
  "contract": "https://contracts.example.org/orders/payments/1",
  "operation": "charge",
  "effects": "write",
  "businessKey": "/order",
  "reconcile": "chargeStatus"
}
```

The other fields of the entry are left out here. See the
[orders catalog](../examples/orders/catalog.json).

## Business key

An effect ID contains the execution ID. If an application starts the same
order again under a new execution, the effect ID changes, and a provider
that compares effect IDs would charge twice.

`businessKey` is a JSON Pointer into the input. The engine reads the value
when the call is due and passes it to the provider with the effect ID. The
provider must treat two deliveries of the same operation with the same key as
one action and give the same answer.

- The value must be a string that is not empty. A pointer that can never give
  one is the compile error `INVALID_BUSINESS_KEY`. It is reported alone,
  without a finding for the reconcile operation that reads the same key. At
  run time a key that is absent from the input, not a string or empty is an
  [evaluation fault](engine.md#evaluation-faults) with that code. Nothing
  is sent.
- Choose a value that names the action. If a loop or a map can write twice
  for one order, the order number alone is too coarse, and the second write
  would be dropped as a duplicate.
- [The check command](checking.md) warns with `NO_BUSINESS_KEY` about a write
  without a key.

## Reconcile operation

After a lost response the effect is `uncertain`, and history never permits a
blind resend. `reconcile` names a read operation of the same contract that
says what became of one attempt. The engine may call it for an uncertain
effect. The input is `{ key, effect, attempt }` with the business key, the
effect ID and the number of the uncertain attempt. Every report repeats `key`.

| `status` | Other fields | Meaning | Recorded event |
| --- | --- | --- | --- |
| `completed` | `output` | The write was done | `succeeded` with `output` as payload |
| `failed` | `code`, `value` | The write was refused with a declared error | `failed`, `declared`, with the code and `value` as payload |
| `notStarted` | | Nothing was done, and this attempt will be refused | `fencedNotStarted` |
| `unknown` | | The provider cannot tell | None. The effect stays uncertain |

`notStarted` is a promise, not only a lookup. The first request may still be
under way. Once a provider has given this answer, it must refuse that attempt
and any earlier one of the same effect if they arrive later. Otherwise a run
could end as failed or cancelled and the write could still happen. A provider
that cannot refuse a late request answers `unknown`.

Each recorded event carries the digest of the report as `evidence`. The report
must match the output schema of the reconcile operation, repeat the business
key and hold a valid output or declared error of the write. An invalid report
settles nothing.

Replay checks the evidence again and rejects a mismatch with
`INVALID_EVIDENCE`. For a write with a reconcile operation the evidence of
every fence is such a report. Under a 1.2.0 plan the same holds for every
`succeeded` or `failed` event after `uncertain` and for every
`RETRY_EXHAUSTED`: without the report replay refuses them. An operator
who settles an effect by hand supplies one as well.

A write without a status operation has no report. Its operator records the
ordinary event: `succeeded` with the output, `failed` with the declared
error, or `fencedNotStarted` with a note of what was found as evidence.
`succeeded` and `failed` then carry no `evidence`, because replay reads
that field as a status report.

The status call itself has no event and may be repeated. It is no attempt,
and the retry policy does not limit it. The host decides how often and how
long it asks. While the report is `unknown` or the call fails, the effect
stays `uncertain` and the run stays `pending` with that call open. A report
that settles the effect, or an operator, ends the asking.

The compiler pins the full reconcile operation in the plan next to the write.
It reports `INVALID_RECONCILE` if the operation is missing, writes, or cannot
take the key. The provider bound to the write must offer both.

## Declared effects

What an engine records for an answer that cannot be used is in
[what an answer proves](engine.md#what-an-answer-proves). Those rules trust
the declared `effects`, so the declaration of a workflow must be true.
Since 1.2.0 the `effects` that a workflow provides may not be weaker than
those of any operation it calls, in the order `none`, `read`, `write`. A
check with `pure` counts as `none`. Otherwise the compiler
reports `UNDECLARED_EFFECT` at the slot, with the declared and the needed
effects, and names every such slot. An operation that is bound to a
workflow has the effects which that workflow provides, so the rule holds
through a tree of workflows. Workflows of 1.0.0 and 1.1.0 are not checked
and still compile, so their declared effects remain a claim of the author.

## Retry

A [provider binding](provider-bindings.md) at 1.1.0 can carry a retry policy
for its operation. This location is provisional until the maintainers
confirm it.

```json
{ "retry": { "maxAttempts": 3, "backoff": { "initialMs": 100, "factor": 2, "maxMs": 300 }, "deadlineMs": 1000 } }
```

The policy limits attempts that history already allows. It never makes an
uncertain effect certain. Apply it once an attempt is proven not to have had
an effect. A `notStarted` report proves that for a write. For an operation
that only reads, [the contract proves it](engine.md#what-an-answer-proves).

1. The delay after attempt `n` is `initialMs * factor^(n-1)`, at most `maxMs`.
2. If `n` is less than `maxAttempts` and the time since the first claim plus
   the delay does not exceed `deadlineMs`, record `fencedNotStarted` and claim
   again after the delay.
3. Otherwise record `failed`, classified `transient`, with the code
   `RETRY_EXHAUSTED` and the `notStarted` report as payload and evidence. The
   step then takes its `fault` edge. A delay too large to compute is `maxMs`.
   An operation that only reads and a write without a status operation
   have no report. The payload is then a diagnostic of the host, and the
   event has no `evidence`. A run with no attempt left always fails in
   this form.

If a host finds an allowed attempt after the deadline has passed, it claims
the attempt and settles it the same way without sending it. A binding
without a policy gets the default of the host. If the host has none, no
other attempt is allowed and rule 3 applies at once. A host may have a
deadline of its own beside `deadlineMs`. The earlier of the two counts.

## Vectors

The vectors are in [writes.json](../conformance/writes.json), see
[what an engine must pass](vectors.md). The functions are in
[reconcile.mjs](../tools/reconcile.mjs).
