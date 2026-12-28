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
  [evaluation fault](outcomes.md#evaluation-faults) with that code. Nothing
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
`RETRY_EXHAUSTED`: without the report replay refuses them. An operator who settles an effect by hand
supplies one as well.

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

## What an answer proves

Code refuses every answer that the contract does not allow. For a plan from
1.2.0 that refusal is an ordinary exit of the step, and the `effects` that
the operation declares decide what is recorded. An effect that may have
happened is never sent again without evidence. A run does not wait because
an answer could not be used, with one exception: a write of unknown fate
waits as long as its status operation answers `unknown` and no operator
settles it.

An answer that arrives complete is not a lost response, also when it cannot
be used. That is the case in both forms.

- In the success form it is not JSON, is too large or does not fit the
  output schema. It proves that the call was executed.
- In the error form it has a code that the contract does not declare, or a
  payload that does not fit the schema of its code. It proves only that the
  request arrived, so the call may have been executed.

Too large means more bytes than the host accepts, or more than
[128 levels](outcomes.md#depth-of-a-value) of nesting in either form. No
host accepts more than [16,777,216 bytes](outcomes.md#size-of-a-value). A
value that large or that deep fits no schema.

Nothing shows what happened when no answer came in time, the connection was
lost after sending, the server reported an error or the host was
interrupted. The server reported an error if the provider that the
[binding](provider-bindings.md) selects maps its answer to neither form.

| Declared `effects` | The answer cannot be used | Nothing shows what happened |
| --- | --- | --- |
| `none` or `read` | `failed`, `invalidOutput` | No effect. [Retry](#retry), or `failed`, `transient` |
| `write` with `reconcile` | `uncertain`, then the status report | `uncertain`, then the status report |
| `write` without `reconcile` | `failed`, `invalidOutput` | `uncertain` |

- `failed` means that the attempt is over and is not sent again. By itself
  it says nothing about effects. The step takes its `fault` edge, or the run
  ends without one. An answer that cannot be used has the code
  `INVALID_OUTPUT` in the success form and `INVALID_ERROR` in the error
  form, so the `fault` edge can tell them apart.
- An operation with `effects: none` or `read` changes nothing, whatever
  became of the attempt, so it never stays uncertain. The contract is the
  evidence. An answer that cannot be used is not tried again. If nothing
  shows what happened, apply the retry rule. With another attempt allowed,
  record `uncertain` and then `fencedNotStarted` with the operation of the
  plan as evidence. The next attempt keeps the effect ID. With none left,
  record `failed`, `transient` alone.
- A write with a status operation is recorded as `uncertain` and reconciled
  as after a lost response, so the report decides and can still supply the
  output. The record has the reason `invalidOutput` for both forms.
- A write without one whose answer cannot be used was executed, or may have
  been executed in the error form, and what it answered is lost. It settles
  as `failed` and is never sent again. The fault does not claim that nothing
  happened, so route on `fault` to check or undo. If nothing shows what
  happened, the effect stays `uncertain` until someone supplies evidence.
- A host may know that no byte of the request left, for example because
  the connection was refused. A write is still recorded as `uncertain`.
  With a status operation the report settles it as after a lost response,
  so every fence of such a write rests on a promise of the provider that
  replay can check. Without one the account of the host is the evidence of
  the fence, and the retry rule applies.
- An answer that says "not now", such as HTTP 429, is an answer in neither
  form, so nothing shows what happened. The provider may name a shortest
  delay. The next attempt then waits for the longer of that and the delay
  of the policy.
- The first settlement of an attempt stands. An answer that arrives later
  changes nothing in the record, also if it says something else.

A run that is asked to cancel claims nothing more, but an open attempt is
still settled by these rules. An operation that only reads is fenced by
its contract, and a write that is proved not started by its report. No
other attempt follows, and the run ends as `cancelled`. A write of unknown
fate stays `uncertain`, and the run stays `cancelling` until a report or an
operator settles it. If the write turns out to be done, the event is
recorded, no edge is taken, and the run ends as `cancelled`.

`afterAnswer` in [reconcile.mjs](../tools/reconcile.mjs) returns the events
for each case. Plans of 1.0.0 and 1.1.0 and every recorded history keep
their meaning.

These rules trust the declared `effects`, so the declaration of a workflow
must be true. Since 1.2.0 the `effects` that a workflow provides may not be
weaker than those of any operation it calls, in the order `none`, `read`,
`write`. A check with `pure` counts as `none`. Otherwise the compiler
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
that only reads, [the contract proves it](#what-an-answer-proves).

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

[writes.json](../conformance/writes.json) covers a restart under a new
execution, each status report, invalid reports, the retry rule, the resulting
runs, histories with forged evidence and contracts that must be rejected. The functions are in [reconcile.mjs](../tools/reconcile.mjs).
Under `answers` it holds what is recorded for each kind of operation and
each reason, and runs that end without an answer that could be used. Under
`effects` it holds workflows that provide weaker effects than they have.
Regenerate the file with `node tools/orders-example.mjs`.
