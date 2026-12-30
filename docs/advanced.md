# Workflow and plan 1.1.0

[S9](https://github.com/TechSpokes/sops/issues/32) adds structured control flow
to the [1.0 grammar](workflow.md). Follow the [example](../examples/workflows/advanced.yaml)
through its [compiled plan](../examples/plans/advanced.json), [three diagrams](advanced-views.md)
and [portable histories](../conformance/advanced.json).

## Admission and migration

Keep existing 1.0.0 sources, locked plans, distributions and executions pinned.
Opt in by changing the document version to 1.1.0, recompiling, checking
requirements and pinning the new plan and deployment revisions. A version
change alone changes the revision. Resume existing executions with their
original plans. An operator can move a single open run after an explicit
[check](migration.md). Reject unsupported versions before dispatch.

Load the new [workflow](../schemas/workflow/1.1.0.schema.json) and
[plan](../schemas/plan/1.1.0.schema.json) schemas alongside their 1.0.0
dependencies by canonical ID. Validate the source, then check targets,
reachability, scope and availability with the [reader](../tools/workflow.mjs).
The outer graph must be acyclic. Only the bounded call form repeats.
All new forms use the existing [binding grammar](bindings.md). A read of
`/steps/name/output` must be available on every incoming path. Check both
arms of conditional bindings and all parallel inputs, including unreachable
runtime alternatives. Projection bodies retain their isolated captures.

The [S2 rules](plans.md) for ordering and hashing apply. Keep each structured
node intact. Replace every call with its slot and resolved operation, including
calls under parallel names. Resolve map item identities, reply schemas and
reduction state schemas from the lock. Check every slot against the catalog
and every used slot against the provider selection. Preserve the step pointer
and optional actor in the source map. The actor is a label. Authorization
comes from the host. For a branch, append `/parallel/<name>` to the step
pointer using the sorted branch ordinal. Map members and loop iterations
share their authored step pointer. Use `occurrencePointer` on checked paths.

Use the existing [profile manifests](profiles.md). The engine must advertise
extension `org.sops.workflow` at exactly `1.1.0` for this plan version.
Require core plus the following inferred profiles at 1.0.0, with their
transitive prerequisites and any explicit deployment requirements.

| Form | Additional profile | Edge with an output |
| --- | --- | --- |
| decide | None | Neither |
| wait | messaging | received |
| approval | human | approved |
| call with loop | collections | success and exhausted |
| call with map or named parallel | collections | success |
| aggregate | collections | success |

## Steps and results

- **decide** evaluates one boolean binding. True selects `then`, false selects
  `else`. Missing or nonboolean values are evaluation failures.
- **wait** evaluates a nonempty string correlation key once, then reserves a
  request on the exact source and type. A matching reply supplies its locked,
  validated value on `received`. Expiration selects `timeout`.
- **approval** freezes the bound subject. The signal must identify the
  request, subject digest, actor and required permission. The host checks
  the authenticated actor's permission for that occurrence and verifies the
  current subject revision atomically with acceptance. Include the artifact
  revision and content digest in the subject when approving an artifact.
  `approved` exposes the recorded decision. `rejected` and `timeout` expose
  no output. Publication separately rechecks the approved revision.
- **loop** starts with the call input. Validate the initial input. Evaluate
  `done` with only `/state` and zero-based `/index` before each call. Check
  completion first, then exhaustion at `maxIterations`, including zero.
  Each validated success replaces the state. Validate it as call input before
  another invocation. Both normal exits expose the last state. A declared
  operation failure takes `error` without output. An iteration advances the
  occurrence. A retry preserves it.
- **map** freezes an array. **parallel** freezes a nonempty object of named
  calls, each evaluated in the parent scope. Validate all inputs before the
  first claim. Order by source index or ASCII branch name. Claim the earliest
  eligible members up to `maxConcurrency`. Empty maps succeed immediately.
  Preserve nesting. Join by occurrence into an array or named object.
- **requireAll** stops new claims on the first declared error and drains
  issued work before taking `error`. **collect** continues independent
  members and returns a tagged value at each position. Success has
  `{kind:"success",value}`. A declared error has `{kind:"error",code,value}`.
  The call's `error` target remains required for both policies. A collected
  declared error stays in the successful array or object. An uncertain effect
  blocks a durable join. See the [earlier experiment](collections.md).
  Cancellation stops the run and yields no successful aggregate.
- **aggregate** with `flattenOne` removes one array level. The reduction
  form evaluates `seed` in the parent scope and folds in source order using
  only `/state`, `/item` and `/index` in `combine`. Validate the seed and
  every result against the locked state schema. Empty input returns the seed.

## Occurrences, signals and restart

Use the [S8 stream](history.md) and S3 delivery envelope unchanged. Within
an execution and pinned revision, identify a logical occurrence by step ID
and itemPath. Use [] for a scalar call, wait or approval, [i] for a map
ordinal, sorted branch ordinal or loop iteration. Equal values remain
distinct. Set effect to the [plan digest](plans.md) of the JSON array
`[execution, revision, step, itemPath]`. A retry uses the same effect and a
fresh delivery. Pure decisions and aggregates have no external deliveries.

Persist a wait or approval claim with the request key (effect), frozen
subscription or subject and original timer origin before external work.
Recover that timer across restart. Use the host's trusted elapsed milliseconds
from the first registration. An incoming producer cannot supply the clock
or authenticated identity. Verify the [signal](../schemas/signal/1.0.0.schema.json)
before committing an S8 succeeded receipt whose payload references the exact
signal bytes. Check reply data against the locked schema. Use the same
canonical digest as S2 for approval subjects. Never consult a live reviewer,
clock or provider on replay.

1. Process observations in committed order. A reply or decision is eligible
   strictly before timeoutMs. At equality the timeout wins. Record expiration
   explicitly. Elapsed time alone during replay cannot synthesize a receipt.
2. Commit at most one settlement per delivery. An identical redelivery is
   a no-op. Reject conflicting reuse, wrong request, revision, actor permission,
   digest or subscription. Deduplicate event IDs within the producer and
   decision IDs within the approval authority. Late arrivals cannot replace
   a committed timeout or decision.
3. A committed cancellation blocks new claims and continuation. Reconcile
   outstanding claims before closing. A later receipt can settle the delivery
   without resuming the workflow. A fenced attempt remains pending under S8.
   When a join stops, locally cancel each pending fenced checkpoint in that
   join. Apply the same rule to a later fence while draining. A retry already
   claimed before failure must settle or be fenced again. Wait for all issued
   members, then follow the error edge or propagate the provider fault.
   This leaves run cancellation and unrelated steps untouched. A collected
   declared error leaves sibling retries eligible.
4. A nondeclared provider failure stops new work, drains outstanding members
   and terminates with the first provider fault and code. Preserve verified
   receipts when a later binding fails. Return the result payload on
   `returned`. For `terminated` use `{code,value}` for authored failures,
   `{fault,code}` for provider faults and `{fault:"evaluation",step,code}`
   for evaluation failures.

## Reproduce the checks

Run `npm ci` and `npm test` with Node 24. The [example host](../tools/advanced-example.mjs)
generates synthetic input and signal bytes. The [reference fold](../tools/advanced.mjs)
takes a trusted compiled bundle and locked resources, checks history against
independent admission, and recomputes results. Its ready list only identifies
eligible work. The host must win a conditional claim before dispatch.

The [S9 tests](../test/advanced.test.mjs) compare every committed prefix,
including empty input, reversed mixed outcomes, expiration, cancellation
with late delivery and a fenced retry in a failed strict parallel join.
Each fixture stores exact UTF-8 payload strings by hash.
Duplicate arrivals are tested before append and never appear twice in the
journal. The tests also exercise profile subsets, invalid paths, actor checks,
loop bounds, failed joins and 10,000 repeated inputs. These vectors remain
separate from the pinned 1.0.0 distribution.

Regenerate the plan and traces with `node tools/advanced-example.mjs`.
Run `node tools/render-review.mjs` to update the diagrams and YAML links.
