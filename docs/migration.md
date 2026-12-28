# Moving a running execution

An execution stays on the plan it was admitted with. A new version of the
workflow never disturbs it. That is the default, and it is the right choice
for almost every change.

Sometimes a defect sits in a part that a running execution has not reached
yet. An operator can then move that one execution to a corrected plan, to a
corrected deployment or to both. The move is explicit, checked and recorded
in the history. An engine never does it on its own.

## The check

[`checkMigration`](../tools/migrate.mjs) replays the record under both plans
and compares what happened. Everything the run has done must be the same.
Everything it has not reached may change.

The check is given the record with its trusted admission, both plans with
their locked resources, and the deployment revision that the move puts in
force. The deployment in force is `current.deployment` of the admission, or
`deployment` of the header if the run has not moved. The check asks whether
the two deployment revisions are equal. A move that names no deployment
keeps the one in force. Of the deployments themselves the check reads
only what they bind to the slots, for
[open calls to a provider](#open-calls-to-a-provider).

First apply these rules in order. None of them names a step.

| Reason | Applies when |
| --- | --- |
| `CLOSED`, `CANCELLED` | The run has ended, or cancellation was requested |
| `SAME_PLAN` | Both plan revisions are equal, and the deployment of the move is the one in force |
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

The move is allowed if both lists and the open effect IDs are equal, the
new plan can replay the record, and every
[open call to a provider](#open-calls-to-a-provider) keeps its binding.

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

### Open calls to a provider

An attempt is settled only under the binding it was sent under. Only the
provider that got the request knows its effect ID. Another provider
honestly reports that it never started, and the call would be sent again.

The open attempt of a call is its last claim, until an event settles it or
fences it as not started. If that claim names no child, the binding of its
slot must be the same in the deployment in force and in the deployment of
the move. The binding is the entry of the slot in the
[binding document](provider-bindings.md), without the name of the slot,
because a new plan may name the slot differently. Two bindings are the same
if they are equal member by member.

Otherwise the move is refused with `BINDING_CHANGED` and `effects`, the
sorted effect IDs of every such call. This holds for a move of any kind,
not only for one of the deployment alone. Settle those calls under the
binding in force, then check again.

- A claim that names a [child](children.md) was sent to no provider. The
  child is looked up, whatever the slot is bound to afterwards.
- A call that is due and has no claim has no open attempt, and neither has
  one whose last attempt was fenced. Their binding may change.
- A wait and an approval have no slot.

The check applies the rule when it is given what both deployments bind: the
binding in force for each slot of the old plan, and the binding of the move
for each slot of the new plan. A slot without a binding there counts as
changed. The host gives both for every move. The rule comes last, so a
difference between the plans is reported first. The proof stays as it is.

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

`BINDING_CHANGED` names no step. It has `effects`, as
[above](#open-calls-to-a-provider).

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

1. Admit the deployment of the move as for a new run. It has passed
   [preparation](package.md#several-workflows) and
   [provider admission](provider-bindings.md#admission-protocol), and one
   of its workflows has the plan `to`. Otherwise the move is refused with
   `DEPLOYMENT_REFUSED` and `reasons`, the code of every refusal there.
   Examples are `WRONG_PORT` for a slot with a workflow of another
   contract, `CYCLE`, and `PLAN_MISMATCH` for a deployment that holds
   another plan for the workflow.
2. Check the committed history at its current version, with what both
   deployments bind.
3. Append `migrated` with `from`, `to`, the new `deployment` revision and the
   `proof` digest, only if the version is still the same. Otherwise check
   again. In the same commit store `{ revision, deployment }` as `current` in
   the trusted admission.
4. Continue with the new plan and deployment.

The first step is the gate of every new run. Without it a move could put a
deployment in force that no run may start under. A workflow of another
contract in a slot would be started as a child and do its work, and its
caller could not take the result. The check does not repeat this step,
because it reads no package. An auditor who has the deployments can admit
each one again.

Replay compares `current` with the last `migrated` event, and rejects the old
plan with `WRONG_PLAN`. A run can move more than once. A 1.0.0 history
continues at 1.1.0, with its earlier events unchanged.

An open call to a provider keeps its binding, or
[the check refuses the move](#open-calls-to-a-provider). An open call to a
workflow whose child has started needs nothing from the new deployment,
because [that child stays](#runs-that-call-each-other). A child that has
not started is started by the new deployment.

## The deployment alone

A deployment decides who fulfils each slot. A move can change it and keep
the plan: `from` and `to` are then the plan in force, and the deployment
revision is another one. This is how a correction in a called workflow
reaches a parent that is running. The new deployment binds the slot to the
corrected workflow, and every child that starts from then on is that one.

- The deployment is admitted first, as for any move.
- `CLOSED`, `CANCELLED` and `SAME_PLAN` apply as for any move.
- Nothing of the plan can differ, so the check allows it, unless an
  [open call to a provider](#open-calls-to-a-provider) would get another
  binding.
- The proof has the same fields, with `from` equal to `to`. It proves the
  state of the record at the move and nothing of either deployment. The
  deployment is in the `migrated` event. The trusted admission holds only
  the last one in `current`, so an earlier one rests on the record.
- The `migrated` event records the new deployment, `current` names it, and
  the [audit](#audit) repeats the check as for any move.

A `migrated` event that changes neither the plan nor the deployment is
refused by replay with `WRONG_MIGRATION`. After a move of the deployment
alone replay takes the same plan, with an admission whose `current` names
the new deployment.

## Runs that call each other

A [child run](children.md) and its parent are two runs. Each one moves by
itself, with its own check, and no check reads the other run.

**The parent moves.** For the check, an open call to a workflow is an open
call like any other. `calls`, `contracts` and the open effect IDs decide.

- The `parent` header of the child names the call as its delivery does: the
  execution of the parent, the revision in the header of the parent's
  history, the step, the item path and the effect. A move changes none of
  them. The revision is never the plan in force. So the child is still the
  child, under the same ID.
- Nothing of the child is compared with the new plan or the new deployment
  of the parent. A child that has started goes on under its own admission,
  with its own plan revision and deployment, also if the new deployment
  binds the slot to another workflow or to a provider.
- A child is admitted with the workflow that the deployment in force of the
  parent binds to the slot at that moment. The new binding therefore holds
  for every child that starts after the move: for a later call, for a later
  attempt, and for a call that was claimed before the move and had not
  started. Only a child that exists is kept. In the records, the deployment
  in the header of a child is therefore one that was in force for its
  parent between the claim that started it and the event that settles the
  call. [The audit of a child](#a-child-and-its-parent) checks this.
- A claim keeps its form. If the new deployment binds the slot to a
  provider, no child starts for a claim that names one. Its
  [steps](#a-claim-that-names-a-child-under-a-provider) are below.

### A claim that names a child under a provider

The deployment in force binds the slot to a provider, and an open claim of
the call names a child. Whether a start was sent or not, do this:

1. Look up the run under the ID of the child.
2. If it is the child, keep it. The call waits for it and takes its result
   as before the move. If another run has the ID, the call ends with
   [`WRONG_CHILD`](children.md#start-and-wait).
3. If no run has the ID, refuse this attempt from now on, in the same
   commit that found nothing. Record `uncertain`, unless the record has it,
   and then `fencedNotStarted` with the lookup result as evidence. A fence
   directly after the claim is no valid transition.
4. Claim again. The new claim has the next attempt and no `child`. It is an
   ordinary call to the provider.

Never refuse without the lookup. A child that has started would go on
without a caller, and the provider would do its work a second time. The
[audit of a child](#a-child-and-its-parent) refuses such a pair of records
with `FENCED_CHILD`.

The refused attempt does not count for the
[retry policy](writes.md#retry) of the provider binding, because it was
never sent under that binding. The policy counts its attempts and its
deadline from the first claim without `child`. In the record the attempt
numbers go on, so that claim has attempt 2 or more.

**The child moves.** Its own check decides. `CONTRACT_CHANGED` refuses a
plan that provides something else, down to the schemas, so the caller still
gets what the contract says. The caller does not look at the plan or the
deployment of the child. It records nothing when the child moves, and it
takes the result by the contract. The `parent` header of the child stays as
it is.

A correction that needs both runs is two moves, each with its own check, in
either order.

**Chains of calls.** Preparation allows no cycle and at most 8 workflows in
a chain of calls. That holds within one deployment. A move admits its
deployment and looks at no other run, so it holds for each deployment and
not for a tree of runs. A child keeps the deployment that it was admitted
with, and its own children start under the deployment in force for it. A
chain of runs can so pass through several deployments. It can be longer
than 8 and come back to a workflow, once for each move. It still ends,
because every deployment ends its own chains and only a move joins two of
them.

## Audit

Replay trusts `current` in the admission. It does not repeat the check, because
it has only one of the plans. An auditor who has all of them can.
`auditMigrations` goes through the `migrated` events, checks the record before
each one again and compares the digest. A move with another proof, or at
another point of the record, is an `INVALID_PROOF`.

The proof does not cover what a deployment binds. An auditor who has the
deployments gives what each one binds, and the audit repeats the rule for
[open calls to a provider](#open-calls-to-a-provider) at every move. A move
that broke it is a `BINDING_CHANGED`, with the sequence of the event.

### A child and its parent

Each run of a tree passes replay and this audit by itself. What ties a
child to its parent is checked with both records. `auditChild` takes the
history of the parent and the history of the child.

| Code | Meaning |
| --- | --- |
| `WRONG_CHILD` | No claim of the parent names the run as its child, or the `parent` header of the run does not name that call |
| `FENCED_CHILD` | The claim that would have started the run was fenced as not started |
| `WRONG_DEPLOYMENT` | The deployment in the header of the run was not in force for the parent between that claim and the event that settles the call |
| `WRONG_WORKFLOW` | No such deployment binds the plan revision in the header of the run to the slot of the call |

The claim that started a child is the last one that names it. A claim
before it was fenced after a lookup that found no run, and a fenced claim
starts nothing. The call is settled by its `succeeded` or `failed` event. A
record without one is open to its end. The deployments in force in that
time are the one at the claim and the one of every `migrated` event in
between. So a child cannot start under a deployment that its parent moved
to after the call was settled, or never had, or left before the claim.
`WRONG_WORKFLOW` needs what each deployment binds, as for the open calls
above. The other three need the two records alone.

This also guards the deployment of an earlier move. The proof does not
cover it, and the trusted admission holds only the last one. A record whose
earlier `migrated` event names another deployment no longer fits a child
that started under the real one.

## Identity after a move

The execution ID, the header and every effect ID stay as they are. Effect IDs
of open and of future calls are derived from the revision in the header, not
from the plan in force. Deliveries and checkpoints carry the header revision
as well. A provider therefore sees no difference, a retry after the move is
recognized as the same effect, and [child runs](children.md) keep their ID
and their `parent` header.

## Vectors

[migrations.json](../conformance/migrations.json) has allowed and rejected
changes to completed, open and due steps, with and without recorded
transitions, moves between 1.1.0 and 1.2.0 and changed schemas. Two plans
there differ only in the name of a parallel member, once with claims and
once without. Two records have a claim that only the new plan refuses with
`JOIN_STOPPED`, once with another join and once with the same. `moved` is a
run that finished after its move. A case with `deployment` names the
deployment revision of the move. Without one the deployment stays, so equal
plans are a `SAME_PLAN`. A case with `bindings` gives what both deployments
bind, in `from` and `to`. Some of them have an open call to a provider
whose binding changes, in flight, uncertain or fenced.

`trees` has runs that call each other. Each has the finished `parent` and
its `children`, every run with its admission, history, payloads and result.
The checks of their moves are among the cases.

| Run | What moves |
| --- | --- |
| `parent moved while its child runs` | The parent, to another plan and deployment |
| `child moved while its parent waits` | The child |
| `parent and child moved`, `child and parent moved` | Both, in either order |
| `deployment moved alone` | The parent, to another deployment. One child was started before, one starts after |
| `child started after its parent has moved to another plan` | The parent. The later call still has the revision of the header |
| `slot bound to a provider after the move` | The parent, to a deployment without a workflow for the slot. The started child is kept |
| `call claimed before the move and started after it` | The parent. The child is what the new deployment binds |
| `call claimed again after the move` | The parent. The first attempt started nothing, the second starts under the new binding |
| `call claimed for a workflow and not started, slot bound to a provider after the move` | The parent. The attempt is refused and the next claim is an ordinary call |
| `call claimed for a workflow, slot bound to a provider before the start` | The parent. The record has `claimed`, `migrated`, `uncertain`, `fencedNotStarted` and the second claim |

`deployments` says what each deployment binds to every slot: a workflow by
its plan revision, or a provider by a name. The deployment revisions of the
vectors are labels. Each is the digest of a name and not of a package, and
stands for the deployment of every plan that is used with it. `admissions`
has deployments as the plan of a run and the workflow of each slot, with
the reasons that refuse them at the first step of the move.

Every run passes the audit, also with these bindings, and every child
passes the audit against its parent. `headers` has the `parent` headers
that do and do not make a run the child of `delivery`, a call that was
claimed after a move. `refused` holds records that a replay or the audit
refuses, as `check` says, with the code in `error`. Two of them moved while
a call to a provider was uncertain. The audit needs the bindings to refuse
them. With the check `child` an entry holds a `parent` and a `child`. Each
of the two replays and passes the audit by itself, and the audit of the
child against the parent refuses the two together. One of them has a fence
on a claim whose child exists. Regenerate the file with
`node tools/migration-example.mjs`.
