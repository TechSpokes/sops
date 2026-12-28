# Moving a running execution

An execution stays on the plan it was admitted with. A new version of the
workflow never disturbs it. That is the default, and it is the right choice
for almost every change.

Sometimes a defect sits in a part that a running execution has not reached
yet. An operator can then move that one execution to a corrected plan. The
move is explicit, checked and recorded in the history. An engine never does
it on its own.

## The check

[`checkMigration`](../tools/migrate.mjs) replays the record under both plans
and compares what happened. Everything the run has done must be the same.
Everything it has not reached may change.

First apply these rules in order. None of them names a step.

| Reason | Applies when |
| --- | --- |
| `CLOSED`, `CANCELLED` | The run has ended, or cancellation was requested |
| `SAME_PLAN` | Both revisions are equal |
| `CONTRACT_CHANGED` | `provides` differs, or the content of a schema it refers to |

Then drop recorded `transition` events and list the facts of each plan in
replay order. A history without them therefore gives the same verdict.

- **A step with calls, a wait or an approval** gives one fact when it begins,
  before the fact of its edge. A loop gives one for each iteration. The fact
  has the `step` and the item path `[]`, also in a loop. Once the record has
  a claim for one of its members it also has:
  - `join`, the join of a map or parallel step
  - `calls`, one digest for each member in position order, also for a member
    that is a [check](checks.md). It covers [the request](#the-request) that
    the host receives, without the name of the slot
  - for the step where the run waits, `stopRule`, if a recorded failure has
    stopped the join. It is `firstRecorded` before 1.2.0 and
    `lowestPosition` since, see [several failures](outcomes.md#several-failures-in-one-join)
  - for that step also `contracts`, the content of every schema that each
    request refers to, directly or through other schemas
- **An edge taken** gives the `step`, `itemPath`, `edge` and `reads` of its
  [transition](trace.md), and `outcome`, all that later steps can read of it.

A step that is due but was never claimed is only a position, so its input may
change. Steps such as `decide` that need no answer count as taken as soon as
the record determines them.

The content of a schema is its text in the lock. The check compares texts and
validates no value with them, so it refuses no keyword. Replay under each
plan still applies [the rules of that plan](checking.md#exact-rules).

The move is allowed if both lists and the open effect IDs are equal and the
new plan can replay the record.

If the new plan cannot read the record to its end, its list ends with the
fact of the step where it stops. That fact has no `stopRule` and no
`contracts`, and the two are not compared at that step. A plan reads the
record twice: every event by the rules of the [journal](history.md), then
the steps. If the journal of the new plan refuses an event, the steps are
read from the events before it, and the list ends with the step that the
event belongs to. `JOIN_STOPPED` is such a refusal: the record has a claim
in a join that has stopped under the new plan.

### The request

The digest in `calls` is the [plan digest](plans.md) of an object with
exactly these fields. The digest sorts them, so they have no order. A
verdict depends only on whether two such digests are equal, so an
implementation may compare the fields instead.

| Field | Content | Present |
| --- | --- | --- |
| `step` | ID of the step | Always |
| `itemPath` | `[]`, or the position in a map or a parallel step, or the iteration of a loop, as `[i]` | Always |
| `effect` | [Effect ID](advanced.md#occurrences-signals-and-restart) of the member | Always |
| `branch` | Name of the member | In a parallel step |
| `input` | The input value | For a call |
| `operation` | `operation` of the step or the member, as the plan has it | For a call |
| `reconcile` | `reconcile` of the step or the member, as the plan has it | If the plan has one there |
| `businessKey` | Value of the [business key](writes.md) in the input | If the operation declares one |
| `wait` | `wait` of the step, as the plan has it | For a wait |
| `correlation` | The correlation value | For a wait |
| `approval` | `approval` of the step, as the plan has it | For an approval |
| `subject` | Plan digest of the subject value | For an approval |

The name of a parallel member is covered. It is part of the request, and
the result of the member is kept under it. A plan that renames a member of a
step with a claim therefore gives `CALLS_CHANGED`. The name of the slot is
not covered. It says which requirement the member uses, and the operation
behind it is covered.

## The verdict

An allowed move returns a proof and its [digest](plans.md). Store the proof
next to the payloads.

| Field | Content |
| --- | --- |
| `from`, `to` | Both plan revisions |
| `version` | Number of events the check covers |
| `transitions` | Every edge taken, in the form of the `transition` event |
| `open` | Sorted effect IDs of the open calls |

`transitions` holds `step`, `itemPath`, `edge` and `reads` only.

Otherwise the verdict names the step and item path of the first fact in the
old plan that differs, and the first reason that applies to it.

1. `PATH_CHANGED`: another step or edge comes at this point.
2. `JOIN_CHANGED`: `join` or `stopRule` differs.
3. `CALLS_CHANGED`: `calls` differs.
4. `CONTRACT_CHANGED`: `contracts` differs.
5. `READS_CHANGED`: `reads` differs.
6. `OUTCOME_CHANGED`: `outcome` differs.
7. The code of the replay error, if the new plan stops reading the record
   here. For example `INVALID_CLAIM` if fewer calls may now be open.

A refusal of the journal comes last as well, at the step of the refused
event and not at the first step of the run. `JOIN_STOPPED` is the verdict
only if `join` and `calls` of that step are the same in both plans, so that
only the version of the new plan stops the join earlier. An example is a
move from 1.2.0 to 1.1.0, where the first recorded failure stops the whole
join, with a record that claims a member below the failed one. With another
`join` the verdict is `JOIN_CHANGED`.

If an edge now leads to another step, the difference shows at the step that
the old plan went to.

## The move

1. Check the committed history at its current version.
2. Append `migrated` with `from`, `to`, the new `deployment` revision and the
   `proof` digest, only if the version is still the same. Otherwise check
   again. In the same commit store `{ revision, deployment }` as `current` in
   the trusted admission.
3. Continue with the new plan and deployment.

Replay compares `current` with the last `migrated` event, and rejects the old
plan with `WRONG_PLAN`. A run can move more than once. A 1.0.0 history
continues at 1.1.0, with its earlier events unchanged.

The check compares plans, not deployments. Make sure that the new deployment
still sends an open call to a provider that knows its effect ID.

## Audit

Replay trusts `current` in the admission. It does not repeat the check, because
it has only one of the plans. An auditor who has all of them can.
`auditMigrations` goes through the `migrated` events, checks the record before
each one again and compares the digest. A move with another proof, or at
another point of the record, is an `INVALID_PROOF`.

## Identity after a move

The execution ID, the header and every effect ID stay as they are. Effect IDs
of open and of future calls are derived from the revision in the header, not
from the plan in force. Deliveries and checkpoints carry the header revision
as well. A provider therefore sees no difference, a retry after the move is
recognized as the same effect, and [child runs](children.md) keep their ID.

## Vectors

[migrations.json](../conformance/migrations.json) has allowed and rejected
changes to completed, open and due steps, with and without recorded
transitions, moves between 1.1.0 and 1.2.0 and changed schemas. Two plans
there differ only in the name of a parallel member, once with claims and
once without. Two records have a claim that only the new plan refuses with
`JOIN_STOPPED`, once with another join and once with the same. `moved` is a
run that finished after its move. Regenerate it with
`node tools/migration-example.mjs`.
