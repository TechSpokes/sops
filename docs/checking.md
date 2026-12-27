# Find weak spots before the first run

One command shows what the compiler could not prove, logic that cannot do
what it seems to do, and every way a workflow can end.

```sh
node tools/check.mjs examples/support/workflow.yaml examples/support
```

The second argument is a directory with `catalog.json`, `dependencies.json`
and `payloads.json`. The command runs offline. None of its results change
the plan or its revision.

## Bindings

The compiler compares every binding with the schema of its target. This
covers call inputs, results, error payloads, decisions, loop conditions,
wait keys and aggregates. It understands types, object fields, arrays, string
enums and constants. Other constraints, such as a minimum length, are left to
run time.

| Status | Meaning | From 1.2.0 | In 1.0.0 and 1.1.0 |
| --- | --- | --- | --- |
| `incompatible` | No value can fit | Compile error with source line | Listed |
| `runtime` | Depends on the data | Listed | Listed |

`compile` in [plan.mjs](../tools/plan.mjs) returns the list next to the
bundle. `compilePlan` returns the bundle alone. A listed binding is not a
defect. It is a place where bad data ends a run after earlier calls may have
completed, so tighten the schema where you can.

| Code | Reason |
| --- | --- |
| `TYPE_MISMATCH` | The types do not match, such as text for a decision |
| `MISSING_PATH` | The path cannot exist, such as `code` after `then` |
| `MISSING_PROPERTY`, `EXTRA_PROPERTY` | A required field is absent or a field is not allowed |
| `OPTIONAL_PATH`, `OPTIONAL_PROPERTY` | The value may be absent |
| `CHECK_PATH`, `CHECK_PROPERTY` | The schema does not describe this field |
| `CHECK_SCHEMA`, `CHECK_ITEMS` | The target has constraints that need the data |
| `CHECK_STATE` | A loop result may not fit as the next input |
| `INCOMPLETE_ROUTE`, `UNKNOWN_CASE` | See [routes](outcomes.md#route-by-key) |

## Warnings

| Code | What it points at | What to do |
| --- | --- | --- |
| `CONSTANT_DECISION` | A decision on a literal | Remove the decision or read a value |
| `SAME_TARGET` | All edges of a step lead to one step and nothing reads which was taken | Handle the edges separately, or read the outcome |
| `UNCHECKED_COLLECT` | A `collect` result is returned or written although no decision looked for failed members | Check the members, then decide |
| `APPROVAL_SUBJECT` | A result returned after an approval was not in its subject | Approve what you return |
| `WRITE_IN_REQUIRE_ALL` | A stopped join over writes, where [timing decides which had started](outcomes.md#several-failures-in-one-join) | Read the member list and undo, or use `collect` |
| `UNREACHABLE_ELSE` | Every value of a route has a case | Remove `else`, so a new value is a compile error |

`APPROVAL_SUBJECT` is a heuristic. It compares pointers and does not know
whether two results have the same content.

## Endings

There is one line for each `return` and `fail` step. Another line shows each
call where a provider fault ends the run because it has no `fault` edge.

```text
serviceFailed   FAIL unavailable   always: validatePayment   may: recordOrder, printReceipt, ...   FAIL_AFTER_WRITE
paymentFailed   FAIL declined   always: nothing   may: nothing
```

`always` lists calls that completed on every path to this ending. `may` lists
calls that completed on some paths, and calls whose own result is uncertain.
Those are the members of a map, parallel or loop that did not succeed as a
whole, and any call that ended with a provider fault. A declared error of a
single call counts as not completed.

`FAIL_AFTER_WRITE` marks an ending without a result after a write may have
completed. The caller sees a failure, but something has changed. There are
two ways to act on it.

- Add a compensating call on that route, such as a refund, before the
  failing step.
- Return a payload that says what was completed. `/steps/name/outcome` and
  `/entry` provide the facts.

The report uses sets per step and does not list paths, so its cost does not
grow with the number of paths.

## Examples

[reports.json](../conformance/reports.json) holds the results for every
example workflow. Regenerate it with `node tools/check.mjs --examples`. A new
unproven binding or warning then shows up in review. The advanced example has
two expected warnings. It returns collected errors unchecked, and its approval
covers a different result than the one returned. It is a published 1.1.0
example and stays as it is.
