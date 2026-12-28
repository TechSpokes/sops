# Test a workflow without providers

Operations may answer differently every time, but the logic around them does
not. A script supplies the answers, so you can test that logic offline.

```sh
node tools/test-workflow.mjs examples/scripts/*.yaml
node tools/explore.mjs examples/scripts/support.yaml
```

Both commands exit with 1 when something is wrong.

## Scripts

A [script](../schemas/script/1.0.0.schema.json) names a workflow, its
dependency directory and a list of cases. Paths are relative to the script.
See the [examples](../examples/scripts).

A script file is plain data, like a [workflow](workflow.md): YAML 1.2 or
JSON with unique text keys and without anchors, aliases and tags. A number
may have a fraction, because an answer may hold one.

```yaml
schemaVersion: 1.0.0
workflow: ../support/workflow.yaml
dependencies: ../support
cases:
  - name: declined refund is explained
    input: { order: A1, amount: 3, message: Please help, items: [] }
    answers:
      classify: { ok: { label: refund } }
      refund: { error: { code: declined, value: { reason: expired } } }
      explain: { ok: { ticket: T1 } }
    expect: { status: returned, step: replied }
```

An answer is keyed by the step. Use `review/2` for one map item or loop
iteration and `checks/left` for a parallel branch. The exact key wins over
the step key.

| Answer | Use |
| --- | --- |
| `ok` | The output of the operation |
| `error` | A declared error with `code` and `value` |
| `fault` | A provider fault. `classification` and `code` are optional |
| `signal` | `kind` is `reply` with a `value`, `approved`, `rejected` or `timeout` |
| `unusable` | A complete answer that [cannot be used](#answers-that-cannot-be-used) |
| `answers` | The answers inside the [workflow that answers the call](#called-workflows) |

Answers pass the same schema checks as real ones, so a script cannot supply
something the contract forbids. A step without an answer fails the case.
`expect` compares only the fields you list. `step` is the step that ended the
run. For a terminated run, `code`, `value` and `fault` belong to the error.

An answer that the run does not need fails the case too, so a case says
nothing that is not true of its run.

| Problem | The answer |
| --- | --- |
| `UNKNOWN_STEP` | Its step is not in the workflow |
| `UNUSED_ANSWER` | No call took it. The run ended before the step, the step takes no answer, the item does not exist, or every item has an answer of its own |

An answer is named by its keys from the top of the case, joined with a dot,
as in `review.ask`. Each of the two problems is listed once, with all its
answers in [canonical key order](plans.md), after the differences from
`expect`. Answers under one that no call took are not read. What a table
gave is kept under the name of the table, so two tables with the same
content are two tables.

Calls start as early as allowed and finish in position order. List names in
`order` to finish those first. A name there that no call of the run had is
the problem `UNUSED_ORDER`, named and listed like an unused answer. A failed
case prints the path it took.

## Answers that cannot be used

A provider can answer something that the contract does not allow. `unusable`
holds that answer, as `ok` for the success form or as `error` for the error
form. A case can so prove that the `fault` edge is taken.

```yaml
answers:
  classify: { unusable: { ok: { label: praise } } }
  charge:
    unusable: { error: { code: closed, value: {} } }
    report: { key: A1, status: failed, code: declined, value: { reason: no funds } }
```

- The answer must be one that cannot be used: an output that does not fit, a
  code that is not declared, or a payload that does not fit its code. An
  answer that fits is reported as `USABLE`.
- The call ends as [what an answer proves](writes.md#what-an-answer-proves)
  says. An operation that only reads and a write without a status operation
  fail with the code `INVALID_OUTPUT` or `INVALID_ERROR`.
- A write with a status operation needs `report`, the full answer of that
  operation, which decides. `completed` gives the output and `failed` the
  declared error. `notStarted` ends the attempt with `RETRY_EXHAUSTED`,
  because a script has no retry policy. After `unknown` the call stays
  uncertain and the case fails with `UNCERTAIN` and the step.
- A missing report is `MISSING_REPORT`, one that is not asked for is
  `UNEXPECTED_REPORT`, and one that the contract forbids is `INVALID_REPORT`.
- The rule exists since workflow 1.2.0. In a workflow of 1.0.0 or 1.1.0 the
  answer is refused with `UNSUPPORTED_VERSION`.

## Called workflows

What looks like one operation is often a workflow. `workflows` lists the
workflows that take part in the test. A listed workflow answers every call of
the operation that it provides, in the workflow under test and in the other
listed ones, as if a deployment had [bound](children.md) those slots to it.

```yaml
workflow: ../orders/workflow.yaml
dependencies: ../orders
workflows: [../orders/review.yaml]
cases:
  - name: a person rejects a large order
    input: { order: A1, amount: 101 }
    answers:
      review:
        answers:
          notify: { ok: { ticket: T1 } }
          ask: { signal: { kind: rejected } }
    expect: { status: terminated, step: declined, value: { reason: rejected by the reviewer } }
```

A case answers such a step in one of two ways.

- With no answer for the step, the workflow runs in the same way as the one
  under test, with the input of the call. Its end is the answer, by the
  [outcome table](children.md#outcome). Its own answers are written in
  `answers` under the step, with `order` beside them if needed. A step in
  there can again be a workflow.
- One answer for the step, as for any other call, wins. It is checked against
  the contract alone, so the case also passes with an answer that the
  workflow never gives. Without `workflows` this is the only way.

A case that answers at the step has not run through the tree, and it says
so. The result of each case has `stubbed`, the answers that were taken at a
step although a listed workflow answers it, named like an unused answer and
in the same order. The command prints them below the case. With `--whole`
they are the problem `STUBBED`, the last one of the case, so a case that
was agreed on can be required to run through every workflow.

```sh
node tools/test-workflow.mjs --whole examples/scripts/orders.yaml
```

A problem inside a called workflow names the step after the call, as in
`UNANSWERED review.notify`. Answers under a step that no workflow answers are
`NO_WORKFLOW`. A script is refused in these cases, as a
[package](package.md#several-workflows) would be.

| Code | Reason |
| --- | --- |
| `AMBIGUOUS_WORKFLOW` | Two listed workflows provide the same operation |
| `UNUSED_WORKFLOW` | A listed workflow is never called |
| `WRONG_PORT` | A listed workflow does not provide exactly what the slot requires |
| `CYCLE`, `WORKFLOW_DEPTH` | The calls return to a workflow, or a chain has more than 8 workflows |

## Explore

The explorer needs a sample for each call. `ok` is one valid output and
`errors` has a payload for every declared error. Add `alternatives` when
other outputs lead elsewhere, such as another label for a route.

```yaml
samples:
  classify:
    ok: { label: refund }
    alternatives: [{ label: question }]
    errors: { unreadable: { reason: blurred } }
```

It takes the inputs of all cases and runs every combination of samples, one
provider fault per call, and every order in which calls can start and finish.
Approvals and timeouts need no sample. The report lists the endings it reached
and how often, ending steps it never reached, and these flags.

- The samples of a call are tried in this order: `ok`, the `alternatives` as
  written, each declared error in the [canonical key order](plans.md) of the
  codes, then the fault.
- A run is a row of moves. A move starts the next call that can start, in
  position order, or answers one call that is open. With no call open, the
  next one starts. A call keeps its answer in every order.
- From 1.1.0 every possible move is tried at every point. So a call can
  finish before the next one starts, and after.
- A workflow of 1.0.0 starts every call that can start before one of them
  finishes, because a 1.0 map issues its whole window at once. Only the
  order of the answers varies there. "The first finishes before the second
  starts" does not exist. That is why `repeated-review`, with two items in a
  window of four, has 22 runs.
- For a step that a [listed workflow](#called-workflows) answers, the endings
  of that workflow are the samples of the call. The explorer explores it with
  the input of the call and takes each distinct result, then each declared
  error, then each fault. The samples for its own calls are written in
  `samples` under the step. A sample with `ok` for the step wins. A flag
  inside the workflow is reported with the step in front, as in
  `review: notify INVALID_BINDING_RESULT`.

| Flag | Meaning |
| --- | --- |
| `ORDER_DEPENDENT` | The same answers ended differently in another order. Expected in some 1.0 and 1.1 joins, a defect since 1.2 |
| `EVALUATION_FAULT` | A value was missing or had the wrong type during a run |
| `RUN_LIMIT` | The run had not ended after 10,000 turns. Each claim and each answer is one turn, in each workflow on its own. `--max-turns` sets another number, also for the test command |
| `STUCK` | A call has no answer to try, because the workflow that answers it reached no ending. Also a run that has not ended although it has nothing to claim and nothing open |

Each flag includes the answers that led to it. The number of runs grows
quickly with parallel members, so keep sample inputs to two or three items.
The explorer tries the samples as they are. It reaches a join whose result
is [too large](outcomes.md#size-of-a-value) only with samples of that size.
After `--max-runs` runs for one input, 2,000 by default, the explorer adds as
many random runs and prints the seed. `complete` is then false. Pass the same
`--seed` to repeat the report.

### What a report fixes

A complete exploration, with `complete: true`, has tried every combination
and every order. These parts of its report follow from the workflows and
the script alone, so every implementation gives the same.

- The endings that are reached, which are the names in `endings`. An ending
  is the step that ended the run, the status, and for a terminated run the
  class of its fault or else the code of its error.
- `unreached`, the ending steps that no run reached.
- The `code` and `detail` of each flag.
- The exit code, which is 1 if there is a flag.

The rest is informative. `runs` and the number of runs for each ending
depend on how an implementation walks through the orders, and it may skip
an order that cannot end differently. The `answers` beside a flag are one
example, and the flags have no fixed order. A sampled exploration, with
`complete: false`, is informative as a whole. It is bounded, and the same
tool repeats it with the same seed. Nothing more is promised.

## Codes

Every refusal starts with one of these codes. The text after
`INVALID_SCRIPT` is in the words of the tool. Every other detail is as
shown here. A problem inside a called workflow names the calling step
first, as in `RUN_LIMIT review` and `UNANSWERED review.notify`.

A script that cannot be prepared is refused as a whole, and nothing runs.

| Code | Reason |
| --- | --- |
| `INVALID_SCRIPT` | The file is not YAML with unique keys, or it does not fit the [schema](../schemas/script/1.0.0.schema.json) |
| `UNSUPPORTED_YAML` | The file has an anchor, an alias or a tag, or it names another YAML version than 1.2. The line and the column follow, as in `UNSUPPORTED_YAML 8:21` |
| `INVALID_KEY` | A key is no plain text, or it has an anchor or a tag. The line and the column follow |
| `INVALID_NUMBER` | A number is `.inf` or `.nan`. The line and the column follow |
| A code of the compiler | A workflow of the script does not compile |
| `AMBIGUOUS_WORKFLOW`, `UNUSED_WORKFLOW`, `WRONG_PORT`, `CYCLE`, `WORKFLOW_DEPTH` | The [listed workflows](#called-workflows) do not fit together |

A case that cannot run to its end has one problem.

| Problem | Reason |
| --- | --- |
| `UNANSWERED step` | The step has no answer |
| `INVALID_ANSWER step code` | The answer cannot be given to the step. The second code says why |
| `UNCERTAIN step` | A report of `unknown` left the call open. It names every such call |
| `RUN_LIMIT`, `STUCK` | As for the [explorer](#explore) |

Before each turn a run is looked at in this order: it has ended, it is
`UNCERTAIN` or `STUCK`, it is at the `RUN_LIMIT`, its next call is
`UNANSWERED`. So a run that ends with its last turn has ended, and a call
without an answer at the limit is a `RUN_LIMIT`.

| Code after `INVALID_ANSWER` | Reason |
| --- | --- |
| `EXPECTED_SIGNAL` | A wait or an approval got an answer that is no `signal` |
| `WRONG_SIGNAL` | A call got a `signal`, a wait got a decision, or an approval got a `reply` |
| `NO_WORKFLOW` | `answers` under a step that no workflow answers |
| `USABLE`, `MISSING_REPORT`, `UNEXPECTED_REPORT`, `INVALID_REPORT`, `UNSUPPORTED_VERSION` | See [answers that cannot be used](#answers-that-cannot-be-used) |
| Any other code | The host refuses the answer as it would refuse a real one, with `INVALID_PAYLOAD` for a value that does not fit its schema and `UNKNOWN_ERROR` for a code that is not declared |

A case that runs to its end lists what differs from `expect`, then
`UNKNOWN_STEP`, `UNUSED_ANSWER`, `UNUSED_ORDER` and `STUBBED`.

The explorer refuses a script with `MISSING_SAMPLE step` when a call that a
run reaches has no `ok` sample, and with `MISSING_SAMPLE step code` when one
of its declared errors has none. Its flags are `ORDER_DEPENDENT`,
`EVALUATION_FAULT`, `RUN_LIMIT` and `STUCK`.

## Vectors

[scripts.json](../conformance/scripts.json) has the result of each case of
every example script and the report of the explorer. The result of a case
is its `problems`, its `stubbed` answers and how the run ended. `changed`
holds scripts that go wrong, with the problem of the case or the code that
refuses the script. A script there with `whole` was run with `--whole`,
and one with `turns` with that number as `--max-turns`. `files` holds the
workflows of a script that are no examples. `texts` holds script files as
they are written that are refused before anything is read from them. Every
code of this page has a vector. Regenerate the file with
`node tools/scripts-example.mjs`.

Every result of a case is normative. Every report under `explore` is
complete. Compare [what a report fixes](#what-a-report-fixes) of it. The
numbers of runs are those of the reference tool.
