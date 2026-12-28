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
| `edge` | The authored edge, named by its pointer inside the step, or one of the names below |
| `reads` | Each pointer the step read, in the order below, with the [digest](plans.md) of its value |

| Extra edge | Meaning |
| --- | --- |
| `repeat` | A loop condition was false and another iteration was due |
| `returned` | The workflow ended with a result |
| `terminated` | The workflow ended with a declared error or a fault |

A map or parallel step has one entry. Its members are already visible as
deliveries. Reads inside a `project` body or a `combine` binding are left out,
because they follow from the listed sources. If a read fails, the terminal
result names the fault. In a 1.2.0 plan the step still reads the rest of its
bindings, so the entry holds every read that gave a value. A read inside a
value that is [too large](outcomes.md#size-of-a-value) is left out. In
earlier plans the entry holds the reads before the failure.

A cancellation request overtakes every edge that no earlier event has
followed. The run did not take these edges, so a trace leaves them out. If an
answer is the last event before the request, the step that waited for it has
no entry. Neither has a step whose answer arrives after the request. See
[cancel a run that waits](history.md#cancel-a-run-that-waits) for what the
host records for an open wait or approval.

Every implementation must read in the same order. Walk the compiled plan in
its [canonical key order](plans.md), where integer keys come first in
numeric order. Read `choose` as the condition and then the selected branch,
`project` as the source and then the captures, parallel members by sorted
name, and an aggregate as its input and then its seed. The `readOrder` vector
covers these cases. The same pointer can appear more than once.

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

- Append the transitions since the last event together with the next event,
  in one commit and before that event. No extra commit is needed.
  `pendingTransitions` returns them.
- The next event can be the terminal event. An engine that ends the run in the
  commit of the last answer appends the answer, then the transitions that
  follow from it, then the terminal event. A run that needs no answer at all
  holds only transitions and the terminal event.
- Replay computes every transition again. A recorded one that differs is
  rejected with `TRANSITION_MISMATCH`. This points to a defect or to tampering.
- Recording may begin during a run and may stop. It cannot skip an edge and
  then continue. A gap between two recorded transitions is rejected.
- Commit a cancellation request alone and drop the transitions that were
  waiting. No transition follows it.
- The schema accepts any edge name. The plan decides which names are valid.
- The workflow and plan versions do not change. A 1.0 or 1.1 plan can have a
  history at 1.0.0 or 1.1.0.

`replayHistory` checks delivery rules alone and has no payloads. It accepts
the shape and position of a transition. The full replay in
[advanced.mjs](../tools/advanced.mjs) checks its content.

## Vectors

[traces.json](../conformance/traces.json) holds the expected entries and text
for the five released 1.1 histories, four runs with recorded transitions, and
the changes that a replay must reject. In `overtaken`, `before` is the trace
until a cancellation request and `trace` the one after it. Regenerate it with
`node tools/advanced-example.mjs`.
