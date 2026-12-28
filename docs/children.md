# Child workflows

A slot can be bound to another workflow instead of a provider. The author
sees no difference. The parent names a contract, and the deployment decides
who fulfils it. The [orders example](../examples/orders/workflow.yaml) sends
large orders to a [review workflow](../examples/orders/review.yaml), where a
person has two days to decide.

## Start and wait

The call is an ordinary claimed effect of the parent. The execution ID of the
child is the [canonical digest](plans.md) of `["sops.child", effect]`, where
`effect` is the effect ID of the call. Every attempt therefore addresses the
same child.

1. Commit the claim. Its delivery uses the
   [1.1.0 envelope](../schemas/execution/1.1.0.schema.json), which adds the
   ID in `child`.
2. Admit the child with the call's input and the plan revision that the
   deployment in force of the parent binds to the slot. The header of its
   [history](history.md) names the `parent` execution, revision, step, item
   path and effect. If the child exists already, do nothing, also when the
   parent [has moved](migration.md#runs-that-call-each-other) to another
   deployment since. The header also pins that deployment. An
   [audit](migration.md#a-child-and-its-parent) compares it with the record
   of the parent.
3. Release the worker. The parent stays suspended until the child ends, also
   for days.

A child is a full run with its own history, waits, retries and children. Both
histories need version 1.1.0. Replay rejects a `child` or `parent` that does
not follow from the effect with `WRONG_CHILD`.

A run under the ID of the child is the child only if its `parent` header
names this call, with the same execution, revision, step, item path and
effect as the delivery of the call. The revision is the one in the header
of the parent's history. It is not the plan in force, so a parent that has
moved to another plan or deployment still finds its child. Neither run
compares the plan or the deployment of the other.

A run without the header, or with another one, was not started by this
call, for example a run that was created under that ID beforehand. The
parent does not wait for it. The call ends as `failed`, classified
`permanent`, with the code `WRONG_CHILD`, and the step takes its `fault` edge
or the run ends without one. The other run is left as it is: it is not
looked up as the child, and cancelling the parent does not reach it.

The ID of a child follows from the execution ID of the parent, the plan
revision, the step and the item path, so it is no secret. A host therefore
does not let a client choose an execution ID in the form of a child's ID,
which is `sha256-` and 64 hexadecimal digits.

## Outcome

| The child ends with | The parent records | The parent step takes |
| --- | --- | --- |
| `returned` | `succeeded` with the output | `success` |
| `terminated` with a declared error | `failed`, `declared`, the same code and payload | `error` |
| `terminated` by a provider fault | `failed` with the same classification and code | `fault` |
| `terminated` by an evaluation fault | `failed`, `permanent`, the same code | `fault` |
| `cancelled` | `failed`, `permanent`, code `cancelled` | `fault` |
| Another run has its ID | `failed`, `permanent`, code `WRONG_CHILD` | `fault` |
| A result that does not fit the contract of the slot | `failed`, `invalidOutput`, code `INVALID_OUTPUT`, or `INVALID_ERROR` for a declared error | `fault` |

Deliver the result only after the child has committed its terminal event, and
repeat until the parent has recorded it. A second delivery changes nothing. A
child in a `map` or `parallel` step holds one place of `maxConcurrency` until
it ends, like any other member.

## After a crash

- A claimed call with a child is not uncertain merely because the host
  restarted. Look up the child and wait for it, or deliver its result.
- If the start itself is uncertain, look up the child ID. If the child as
  defined above exists, adopt it and keep waiting. If another run has the
  ID, the call ends with `WRONG_CHILD` as it does there. If no run has it,
  refuse this attempt from now on, in the same commit that found nothing.
  Then record `fencedNotStarted` with the lookup result as evidence and
  claim again. No person is needed. A late start of a refused attempt
  creates nothing, even if the parent has ended.
- A lookup of the child settles only a claim that names one. A claim
  without `child` was sent to a provider, and only that provider can say
  what became of it. This is why such a call
  [keeps its binding](migration.md#open-calls-to-a-provider) in a move.
- A claim that names a child stays one when a move binds its slot to a
  provider. It takes the same lookup, also when the start is not uncertain.
  See [the steps](migration.md#a-claim-that-names-a-child-under-a-provider).

## Business keys

The ID of a child follows from the effect, so a new run of the parent starts a
new child, even for the same [business key](writes.md). It does not find the
old one. The writes inside the child still reach their providers with the same
keys and are recognized there, but a person would be asked again. If a
business action must have one review, give the parent execution an ID that
follows from the action.

A workflow can take the place of a write that names a reconcile operation. It
does not have to provide that operation, because its run can be looked up.

## Cancel

Cancelling the parent requests cancellation of every open child, and of no
other run that has the ID of one. The parent is closed as `cancelled` only
after each child has ended and its result is recorded. A child that finished
first reports its real result. A child that waits for a signal or a decision
ends as [a cancelled run that waits](history.md#cancel-a-run-that-waits).

## Deploy together

A [package at 1.1.0](package.md#several-workflows) holds the parent, its
children and one [composition](../examples/orders/composition.json). The
[binding](provider-bindings.md) of a child slot is
`{ slot, operation, workflow }`, where `workflow` is the plan revision of the
child. Its contract must equal what the child provides. Preparation rejects
cycles and more than 8 workflows in a chain of calls. A
[move](migration.md#the-move) to another deployment passes the same gate.

Provisional, to be confirmed by the maintainers: a child runs under the
grants that the deployment gives to the permissions its contract declares.
Provider admission asks the host to authorize them for the binding of the
slot before the parent can start. The grants of the parent are not passed on.

A parent sees the final outcome only. It cannot follow the progress of a
child or choose a child at run time.

## Vectors

[children.json](../conformance/children.json) has both histories for each
outcome, a cancellation during the wait, and an uncertain start that is
resolved both ways. `foreign` has a parent that finds another run under the
ID of its child: when the result is due, at the lookup after an uncertain
start, and when the parent is cancelled. It also has the headers that do and
do not make a run its child. `compositions` has one that fits the plans and
some that do not. `open` holds a pair in the middle of the wait, from which
both sides can be replayed. The functions are in
[children.mjs](../tools/children.mjs), and a synthetic host in
[children-example.mjs](../tools/children-example.mjs).

[migrations.json](../conformance/migrations.json) has parents and children
that move while the other one waits. See
[moving a running execution](migration.md#vectors).
