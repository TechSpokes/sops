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
  run time it is an evaluation fault with that code, or `MISSING_VALUE`.
  Nothing is sent.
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
every fence is such a report. An operator who settles an effect by hand
supplies one as well. The status call itself has no event and may be repeated.

The compiler pins the full reconcile operation in the plan next to the write.
It reports `INVALID_RECONCILE` if the operation is missing, writes, or cannot
take the key. The provider bound to the write must offer both.

## What an answer proves

Code refuses every answer that the contract does not allow. For a plan from
1.2.0 that refusal is an ordinary exit of the step, and the `effects` that
the operation declares decide what is recorded. A run never waits for ever
because an answer could not be used, and an effect that may have happened
is never sent again without evidence.

An answer that arrives complete in the success form proves that the call was
executed, also when it cannot be used because it is not JSON, is too large
or does not fit the output schema. It is not a lost response.

Nothing shows what happened when no answer came in time, the connection was
lost after sending, the server reported an error or the host was
interrupted.

| Declared `effects` | The answer cannot be used | Nothing shows what happened |
| --- | --- | --- |
| `none` or `read` | `failed`, `invalidOutput` | No effect. [Retry](#retry), or `failed`, `transient` |
| `write` with `reconcile` | `uncertain`, then the status report | `uncertain`, then the status report |
| `write` without `reconcile` | `failed`, `invalidOutput` | `uncertain` |

- `failed` means that the attempt is over and is not sent again. By itself
  it says nothing about effects. The step takes its `fault` edge, or the run
  ends without one. An answer that cannot be used has the code
  `INVALID_OUTPUT`.
- An operation with `effects: none` or `read` changes nothing, whatever
  became of the attempt, so it never stays uncertain. The contract is the
  evidence. Record `uncertain` and then `fencedNotStarted` with the operation
  of the plan as evidence, and apply the retry rule. The next attempt keeps
  the effect ID.
- A write with a status operation is recorded as `uncertain` and reconciled
  as after a lost response, so the report can still supply the output.
- A write without one whose answer cannot be used was executed, but its
  output is lost. It settles as `failed` and is never sent again. The fault
  does not claim that nothing happened, so route on `fault` to check or undo.
  If nothing shows what happened, the effect stays `uncertain` until someone
  supplies evidence.

`afterAnswer` in [reconcile.mjs](../tools/reconcile.mjs) returns the events
for each case. Plans of 1.0.0 and 1.1.0 and every recorded history keep
their meaning.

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
   An operation that only reads has no report. Its payload is a diagnostic
   of the host.

If a host finds an allowed attempt after the deadline has passed, it claims
the attempt and settles it the same way without sending it. A binding
without a policy gets the default of the host. If the host has none, no
other attempt is allowed and rule 3 applies at once.

## Vectors

[writes.json](../conformance/writes.json) covers a restart under a new
execution, each status report, invalid reports, the retry rule, the resulting
runs, histories with forged evidence and contracts that must be rejected. The functions are in [reconcile.mjs](../tools/reconcile.mjs).
Under `answers` it holds what is recorded for each kind of operation and
each reason, and runs that end without an answer that could be used.
Regenerate the file with `node tools/orders-example.mjs`.
