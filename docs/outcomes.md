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

One `fault` has no `value`: the step could not hold what it had put
together. Its `code` is `VALUE_SIZE`. See
[Size of a value](engine.md#size-of-a-value).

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
  `transient` and `permanent`, and `code` is any string. A loop, a map and a
  parallel step have a second form there, with the constants `permanent` and
  `VALUE_SIZE` and without `value`.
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
- An implementation may record a fault for a condition that these pages do
  not cover, for example a called workflow whose stored result can no
  longer be read. It records `failed`, classified `permanent` or
  `transient`, with a code of its own that contains a dot, such as
  `acme.RESULT_UNREADABLE`. No code of these pages contains a dot. A reader
  routes on the classification and takes an unknown code as a plain
  string. Only a recorded fault can have such a code. An evaluation fault
  is computed, so its codes are the ones listed here.
- An uncertain delivery takes no edge. It must be reconciled first.
  [What an answer proves](engine.md#what-an-answer-proves) says which
  attempts are uncertain. An operation that only reads never is.
- A fault says that the attempt is over and is not sent again. It does not
  prove that nothing happened. To undo work, use an ordinary call on the
  `error` or `fault` route.
- Errors in the workflow itself, such as a missing value, still end the run.
  They are [evaluation faults](engine.md#evaluation-faults).
- A loop, a map or a parallel step also takes the edge when what it has put
  together is [too large](engine.md#size-of-a-value). No delivery failed then.

The `error` edge can be left out when no declared error can take it. That is
the case for an operation without declared errors and for a `collect` join.
Otherwise the compiler reports `MISSING_ERROR_EDGE`.

## Bindings that can never succeed

Since 1.2.0 a binding whose value can never fit its target is a compile
error, such as a `decide` on text. The [exact rules](checking.md#exact-rules)
decide which documents compile, so they are the same for every
implementation.

## Faults and limits

An error in the workflow itself, found when a step is due, ends the run as
`terminated` with `{fault: "evaluation", step, code}`. The codes are in the
[rules for an engine](engine.md#evaluation-faults). No value of a run is
nested deeper than [128 levels](engine.md#depth-of-a-value) or has more
than [16,777,216 bytes](engine.md#size-of-a-value). A value is read as
JSON is read everywhere, so a number may have a fraction, also as a
constant in the source. The schema alone decides whether a value is right,
see [numbers](engine.md#numbers).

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

The vectors are in [outcomes.json](../conformance/outcomes.json), see
[what an engine must pass](vectors.md). [Generated workflows](generated.md)
cover combinations of these forms.
