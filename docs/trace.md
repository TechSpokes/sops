# Explaining a run

A trace shows each edge a run took and the values that decided it. It is
computed from the record, so it works on any existing history.

```text
validatePayment -> success /input=sha256-ce793e...
recordOrder -> success /input=sha256-ce793e...
printReceipt -> error /input=sha256-ce793e...
serviceFailed -> terminated
```

This coffee order ended in `serviceFailed` because `printReceipt` declared an
error after the payment and the order were already confirmed.

## Entries

Each entry has four fields.

| Field | Meaning |
| --- | --- |
| `step` | The step that was left |
| `itemPath` | The iteration of a loop as `[index]`. Empty for every other step |
| `edge` | The authored edge, or one of the names below |
| `reads` | Each pointer the step read, in evaluation order, with the [digest](plans.md) of its value |

| Extra edge | Meaning |
| --- | --- |
| `repeat` | A loop condition was false and another iteration was due |
| `returned` | The workflow ended with a result |
| `terminated` | The workflow ended with a declared error or a fault |

A map or parallel step has one entry. Its members are already visible as
deliveries. Reads inside a `project` body or a `combine` binding are left out,
because they follow from the listed sources. If a read fails, the entry holds
the reads before it, and the terminal result names the fault.

## Print a trace

[`trace`](../tools/trace.mjs) takes a prepared replay, the history, the trusted
admission and the payload store. It returns pointers and digests only. Pass
`{ values: true }` to add the values themselves. Treat that output like the
payloads, because it can contain private data.

The command form reads a compiled plan and a file with `history` and
`payloads`. It resolves schemas from `examples/plans`, so it suits the
examples in this repository. It takes admission from the history header.
A host must check its own trusted copy.

```sh
node tools/trace.mjs examples/plans/advanced.json RUN.json
node tools/trace.mjs examples/plans/advanced.json RUN.json --values
```

## Record transitions

History 1.1.0 has an optional `transition` event with the fields above and
a `sequence`. Its `reads` is one digest over the ordered list of
`[pointer, digest]` pairs.

- Append the transitions since the last event together with the next external
  event, in one commit and before that event. No extra commit is needed.
  `pendingTransitions` returns them.
- Replay computes every transition again. A recorded one that differs is
  rejected with `TRANSITION_MISMATCH`. This points to a defect or to tampering.
- Recording may begin during a run and may stop. It cannot skip an edge and
  then continue. A gap between two recorded transitions is rejected.
- No transition follows a cancellation request.
- The workflow and plan versions do not change. A 1.0 or 1.1 plan can have a
  history at 1.0.0 or 1.1.0.

`replayHistory` checks delivery rules alone and has no payloads. It accepts
the shape and position of a transition. The full replay in
[advanced.mjs](../tools/advanced.mjs) checks its content.

## Vectors

[traces.json](../conformance/traces.json) holds the expected entries and text
for the five released 1.1 histories, three coffee-shop runs with recorded
transitions and the changes that a replay must reject. Regenerate it with
`node tools/advanced-example.mjs`.
