# Workflow and plan 1.2.0

Version 1.2.0 lets a step read what happened before it, route by a key and
react to a provider fault. It adds to the [1.1 grammar](advanced.md) and
changes one join rule. Follow the [support example](../examples/support/workflow.yaml)
through its [compiled plan](../examples/support/plan.json) and
[diagrams](support-views.md).

Existing documents stay on their version. To opt in, set `schemaVersion` to
1.2.0, recompile and pin the new revisions. The engine must advertise the
extension `org.sops.workflow` at exactly 1.2.0 for this plan version. An
engine that runs several versions presents the manifest that fits the plan.
Load the [workflow](../schemas/workflow/1.2.0.schema.json) and
[plan](../schemas/plan/1.2.0.schema.json) schemas next to the earlier ones.

## Read an outcome

After step `x` completes, `/steps/x/outcome` holds the edge it took and the
data of that edge.

| Edge | Other fields |
| --- | --- |
| `success`, `exhausted`, `received` | `value` is the output |
| `approved`, `rejected` | `value` is the recorded decision |
| `error` | `code` is the declared error and `value` its payload |
| `fault` | `code` and `classification` |
| `then`, `else`, `cases/<key>`, `timeout` | None |

`/steps/x/outcome` can be read when `x` has completed on every path to the
reader, whichever edge it left by. `/steps/x/output` keeps its meaning and
its stricter rule. When the paths leave `x` by different edges, the type of
`code` and `value` is a union. A field that is absent for the edge taken is
a `MISSING_VALUE` fault. Tell the edges apart first.

```yaml
refused:
  route: { from: /steps/refund/outcome/code }
  cases:
    declined: explain
    unavailable: unresolved
```

### Progress of a failed loop or join

A step that made several calls also reports what it did before it failed.
Use this to undo or report completed work.

| Step | `value` on `error` | `value` on `fault` |
| --- | --- | --- |
| Loop | `state`, `iterations` and `error`, the payload | `state` and `iterations` |
| Map or parallel | All members in order, or by name | The same |

`state` is the last accepted state and `iterations` counts confirmed calls.
Members use the `collect` form, `{kind: success, value}` and
`{kind: error, code, value}`. Two more kinds are `{kind: fault,
classification, code}` and `{kind: notStarted}`. The `code` and
`classification` of the outcome belong to the member that decided the edge.

### Entry record

`/entry` is the outcome of the previous step with its name in `step`. A
handler that several steps share can report where it came from.

```yaml
unresolved:
  fail: unresolved
  payload: { object: { step: { from: /entry/step }, edge: { from: /entry/edge } } }
```

The start step has no entry record. `/entry` always describes the edge just
taken, so after another decision it describes that decision. A handler that
routes on `/entry/step` cannot read a step that some paths skip, even in a
branch for that step. Give the error edge its own handler in that case.

### Scope of a step

The compiler checks bindings against the following schemas, so they are part
of the format. Every object is closed and every listed field is required.

- The scope is `{input, steps, entry}`. `input` is the input schema of the
  workflow. `steps` has the steps that completed on every path. The start step
  has no `entry`.
- A step has `outcome`, and `output` where it is available on every path. Both
  are an `anyOf` over the forms of the edges that lead to the reader. `/entry`
  is the same over the edges into this step, with `step` as a constant.
- `edge` is a constant. On `error` there is one form for each declared error,
  with a constant `code` and its schema as `value`. A step without declared
  errors has no `error` form.
- On `fault`, `classification` is one of `refused`, `invalidOutput`,
  `transient` and `permanent`, and `code` is any string.
- `state` of a loop is `anyOf` of the input and output schema of the operation.
  `iterations` is an integer.
- The output of a `requireAll` join holds the output schema of each member. With
  `collect` it holds `anyOf` the success form and one error form per declared
  error. Progress adds the forms of `notStarted` and `fault`.
- A decision has the strings `id`, `request`, `actor` and `subject`, the
  integer `elapsedMs`, and the constants `kind` and `permission`.
- `flattenOne` gives a list of any items. Other aggregates give their state
  schema.

[checking.json](../conformance/checking.json) has the exact schemas under
`scopes`, each for one step of a plan in
[outcomes.json](../conformance/outcomes.json).

## Route by key

`route` selects the next step by an exact string.

```yaml
choose:
  route: { from: /steps/classify/output/label }
  cases:
    refund: refund
    question: answer
    complaint: answer
```

- `cases` has 1 to 64 keys. Keys and targets are written in the document.
- Keys match by code unit, without trimming, case folding or Unicode
  normalization.
- A string without a case takes `else`. A missing value or a value of
  another type is a fault of the workflow and takes no edge.
- `else` can be left out only when the compiler knows every possible value
  and each has a case. Otherwise it reports `INCOMPLETE_ROUTE`. It knows the
  values of a string `enum` or `const`, declared error codes, edge names
  and the names of preceding steps. The [exact rule](checking.md#exact-rules)
  is part of the format.
- A case outside a known set is an error, `UNKNOWN_CASE`.

In a trace and in `outcome`, the edge is the pointer inside the step, such
as `cases/refund`. JSON Pointer escapes apply, so key `a/b` gives
`cases/a~1b`. In the plan `decide` and `route` become one node kind with
`select`, `type` and `cases`. A `decide` has the cases `true` and `false`.

## Route a provider fault

A call step can name a `fault` edge, also with `map` or `loop`, and so can a
`parallel` step. It is taken when a delivery settles as `failed` and is
classified `refused`, `invalidOutput`, `transient` or `permanent`. Without
the edge the run is terminated, as in 1.1.

- A fault never takes the `error` edge. A payment provider that is down is
  never reported as `declined`.
- An uncertain delivery takes no edge. It must be reconciled first.
  [What an answer proves](writes.md#what-an-answer-proves) says which
  attempts are uncertain. An operation that only reads never is.
- A fault says that the attempt is over and is not sent again. It does not
  prove that nothing happened. To undo work, use an ordinary call on the
  `error` or `fault` route.
- Errors in the workflow itself, such as a missing value, still end the run.
  They are [evaluation faults](#evaluation-faults).

The `error` edge can be left out when no declared error can take it. That is
the case for an operation without declared errors and for a `collect` join.
Otherwise the compiler reports `MISSING_ERROR_EDGE`.

## Bindings that can never succeed

Since 1.2.0 a binding whose value can never fit its target is a compile
error, such as a `decide` on text. The [exact rules](checking.md#exact-rules)
decide which documents compile, so they are the same for every
implementation.

## Evaluation faults

An evaluation fault is an error in the workflow itself, found when a step is
due. The run ends as `terminated` with `{fault: "evaluation", step, code}`,
and with `findings` if the bindings of the step are at fault. Nothing is sent
for that step, and the receipts verified before it stay in the history.

| Code | What the step found |
| --- | --- |
| `MISSING_VALUE` | A read of a value that is absent |
| `EXPECTED_BOOLEAN` | A condition that is not a boolean |
| `EXPECTED_STRING` | A route key that is not a string |
| `EXPECTED_ARRAY`, `EXPECTED_LIST`, `EXPECTED_LISTS` | A list was needed for `project`, `map` or an aggregate |
| `INVALID_STATE` | A seed or a combined state that the schema of the aggregate refuses |
| `INVALID_CORRELATION` | A wait key that is not a string or is empty |
| `INVALID_BUSINESS_KEY` | A business key that is absent from the input, not a string or empty |
| `INVALID_BINDING_RESULT` | A value that the schema of its target refuses |
| `WRONG_FIELDS` | Several problems in the bindings of one step |
| `MISSING_EDGE` | A result for which the plan has no edge |

**Every problem of a step.** A step of a 1.2.0 plan reads all its bindings
to the end and names every problem in `findings`, whatever its code. One
problem ends the run with its own code and a list of one. Several end it
with `WRONG_FIELDS`. So no problem hides behind another, and no order of
reading decides what is reported.

```json
{ "fault": "evaluation", "step": "both", "code": "WRONG_FIELDS", "findings": [
  { "location": "/steps/both/parallel/left/input/from", "code": "INVALID_BINDING_RESULT" },
  { "location": "/steps/both/parallel/right/input/object/id/from", "code": "MISSING_VALUE" } ] }
```

**Wrong fields.** A field is wrong if its read fails with `MISSING_VALUE`,
its `choose` condition with `EXPECTED_BOOLEAN` or its `project` source with
`EXPECTED_ARRAY`. The finding names that read, condition or source.

A wrong field has no value. A value with a wrong field in it has no value
either. That holds for an object or a list with such a field, for a capture,
and for the result of a `project` whose body has one. A read of a value
without one, or of anything below it, is not a further wrong field. Nothing
is read below a condition that has no value. A `project` whose source has
none still reads its captures, but not its body. So every implementation
writes the same list.

**Whole values.** A value that a binding has built is then checked as a
whole. It has one finding: the first check of its row that fails. The
finding names the location of the binding, which is its first key, such as
`/steps/go/input/from` or `/steps/end/return/object`.

| Value | Checks, in this order |
| --- | --- |
| A decision or a loop condition | `EXPECTED_BOOLEAN` |
| A route key | `EXPECTED_STRING` |
| A wait key | `INVALID_CORRELATION` |
| The input of a call, of a parallel member or of a loop | `INVALID_BINDING_RESULT` if the input schema of the operation refuses it, then `INVALID_BUSINESS_KEY` |
| The input of a map | `EXPECTED_ARRAY`, then `INVALID_BINDING_RESULT` if the input schema of the operation refuses any item, then `INVALID_BUSINESS_KEY` if any item has a wrong key |
| The input of an aggregate | `EXPECTED_LIST`, or `EXPECTED_LISTS` for `flattenOne` |
| A seed and each result of `combine` | `INVALID_STATE` |
| A result or a payload | `INVALID_BINDING_RESULT` |

A value with a wrong field in it has no value, so it is not checked. A value
that is [nested too deep](#depth-of-a-value) is refused before the checks of
its row. The key of a value that its schema refuses is not read. The input of
a map is one value, the list, so two refused items are one finding. Each
check of a map goes over the whole list before the next one starts. One
refused item is therefore `INVALID_BINDING_RESULT`, also when an item
before it has a wrong key. A result of a loop that becomes the next input
is checked like the first input, and its finding names `/steps/<step>/loop`.

**An absent key.** The two keys differ here, because they are found in
different ways. A wait key is read by a binding of the workflow. An absent
one is a failed read, a wrong field: `MISSING_VALUE` at its `from`. One that
is there and is `null`, no string or empty is `INVALID_CORRELATION`. A
business key is read by no binding. It is a member of the input that the
step has built, at the pointer of the contract. An absent one is therefore
a wrong key, `INVALID_BUSINESS_KEY`, also where the schema of the input
accepts the value without it.

Which members of a refused value its schema refuses is not part of the
fault, because two validators do not give the same reasons. A reporter
should show them beside the fault. That part is informative.

`findings` and `location` mean the same as in a
[compile finding](checking.md#every-wrong-field). A `location` is the place
in the source document. A finding of a run has no status and names no types,
because the values are in the history. Each location and code appears once.
The list is ordered by location in canonical key order with a place before
the places inside it, and then by code. The order in which members are
written or read has no influence. The bindings of a step are its input, the
inputs of all parallel members, the seed of an aggregate, a decision, a key,
a subject, a result and a payload. They are settled together. A `combine`
binding, a loop condition and a result of a loop are each settled alone.
`faults` in [checking.json](../conformance/checking.json) has a run for each
code alone and for several problems in one step.

**No edge for the result.** The compiler rejects a step that lacks an edge
for something that can happen, with `INCOMPLETE_ROUTE` or
`MISSING_ERROR_EDGE`. A plan from another source can still lack one. When a
step of a 1.2.0 plan gets a result that has no edge, the run ends with
`MISSING_EDGE` at that step. The step takes no edge, and its own receipt
stays verified.

Plans of 1.0.0 and 1.1.0 are frozen. They stop at the first problem and
report its code alone, without a list, and a missing edge remains an
internal error there.

## Depth of a value

No value that is nested deeper than 128 levels enters a run of a 1.2.0
plan, and no binding builds one. A value that is no object and no list has
one level. An object or a list has one level more than its deepest member,
and two if it is empty. So `1` has one level, `[]` and `[1]` have two, and
127 objects or lists inside each other are the most that such a value can
have. Count without recursion, so that a value of any depth gets the same
answer from every implementation.

The limit is checked in two places: where a value enters the run, and where
a binding has built one. A deeper value fits no schema, whatever the schema
allows. The place decides what follows.

| Where | What follows |
| --- | --- |
| The output of a call, or the payload of a declared error | The answer [cannot be used](writes.md#what-an-answer-proves): `INVALID_OUTPUT` or `INVALID_ERROR` |
| A status report | It is no evidence, like one that does not fit its schema |
| The input of a run, or the value of a reply | Refused like one that does not fit its schema. The run does not start, and the reply is not recorded. A replay refuses a history that holds one with `INVALID_PAYLOAD` |
| A value that a binding built | A refused value of an [evaluation fault](#evaluation-faults), before any other check: `INVALID_STATE` for a seed or a combined state, `INVALID_BINDING_RESULT` for every other value, also for a condition, a key and an approval subject |

An approval or a rejection carries no value. The limit is on nesting alone.
How many bytes a value may have is a limit of the host, which treats a
larger value in the same way where it enters.

**Values that the engine assembles.** The engine puts values that passed
this check into values of its own. Those are not checked where they arise.
They can be deeper than 128 levels, and the run goes on.

| Value | Levels at most |
| --- | --- |
| The result of a `requireAll` join | 129 |
| The result of a `collect` join | 130. Each member has up to 129 |
| The [progress](#progress-of-a-failed-loop-or-join) of a failed loop | 129 |
| The progress of a failed join | 130. Each member has up to 129 |
| The outcome of a step, `/steps/x/outcome` | One more than its `value`: up to 129 after one answer, 130 after a failed loop and 131 after a join |
| `/entry` | As that outcome, so up to 131 |

A binding can read any part of such a value. What a binding gives is a
value that it has built, also when it only reads. So a binding that reads
one of these values whole is refused by the fourth row above once the value
has more than 128 levels. After two outputs of 128 levels,
`/steps/x/output/0` can be read, `/steps/x/output` cannot, and a second map
over that list ends with `INVALID_BINDING_RESULT` at its input. Only the
result of a binding is checked. A `project` can go through such a list as
its source and give something smaller.

A JSON reader that follows 128 levels reads every value that enters a run.
An implementation that keeps the assembled values as JSON needs one that
follows 131.

Plans of 1.0.0 and 1.1.0 keep every result they have. A value of more than
128 levels is outside the portable range there, and a host may refuse it.
The reference tools end with `VALUE_DEPTH` where they cannot follow one.

`levels` in [checking.json](../conformance/checking.json) has a history at
128 and at 129 levels for each of these ways in. It also has runs that
read a part and the whole of a value that the engine assembled from
answers of 128 levels. The values are JSON text in `payloads`.

## Several failures in one join

The failure at the lowest position decides the edge, the code and the
classification. The position is the item index of a map or the place of the
branch name in sorted order. Arrival order has no influence.

A failure stops the join at its position. Members after it do not start.
Members before it still finish. If one of them was fenced as not started, it
runs again. This keeps the result the same when a retry is involved. In 1.1
the first recorded failure decides and stops every retry.

Timing still decides how many members after the failing position had already
started. Their work is real, so `value` reports it. Two runs with the same
answers take the same edge, but this list can differ between them.

## Output or declared error

Provisional recommendation, to be confirmed by the maintainers. Model a
result as an output when the operation did its job and the caller is
expected to handle it, such as "over the limit". Model it as a declared
error when the operation could not do what it was asked, such as a declined
payment. Declared errors stop a `requireAll` join. Outputs do not.

## Checks

[outcomes.json](../conformance/outcomes.json) holds small plans, runs with
their expected result and trace, and documents that must be rejected with a
code. Regenerate the lock, plan and vectors with
`node tools/support-example.mjs`. [Generated workflows](generated.md) cover
combinations of these forms.
