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
and compares what happened. The move is allowed only if all of this is the
same, in the same order:

- every step and edge taken, with the [digest of what the step read](trace.md)
- every call, wait and approval that was sent, with its input, operation and
  join
- the result of every completed step, as later steps can read it
- the open calls, with the content of every schema they refer to

The `provides` contract must be the same too, because the caller relies on
it. Everything the run has not reached may change. A step that is due but was
never claimed may get another input. Pure steps such as `decide` count as
taken as soon as the record determines them.

Edges are always computed from the plans, so a history without recorded
transitions gives the same verdict. A run that has ended, or whose
cancellation was requested, cannot be moved.

## The verdict

An allowed move returns a proof and its [digest](plans.md). Store the proof
next to the payloads.

| Field | Content |
| --- | --- |
| `from`, `to` | Both plan revisions |
| `version` | Number of events the check covers |
| `transitions` | Every edge taken, in the form of the `transition` event |
| `open` | Sorted effect IDs of the open calls |

Otherwise the verdict names the first divergence by step, item path and
reason.

| Reason | Meaning |
| --- | --- |
| `SAME_PLAN`, `CLOSED`, `CANCELLED` | There is nothing to move. No step is named |
| `CONTRACT_CHANGED` | `provides` differs, or a schema used by an open call |
| `PATH_CHANGED` | Another step or edge comes at this point |
| `CALLS_CHANGED` | The step sends something else, or joins it differently |
| `READS_CHANGED`, `OUTCOME_CHANGED` | The step read or produced something else |
| A replay error such as `INVALID_CLAIM` | The new plan cannot accept the record |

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

## Identity after a move

The execution ID, the header and every effect ID stay as they are. Effect IDs
of open and of future calls are derived from the revision in the header, not
from the plan in force. Deliveries and checkpoints carry the header revision
as well. A provider therefore sees no difference, a retry after the move is
recognized as the same effect, and [child runs](children.md) keep their ID.

## Vectors

[migrations.json](../conformance/migrations.json) has allowed and rejected
changes, with and without recorded transitions, and a run that finished after
its move. Regenerate it with `node tools/migration-example.mjs`.
