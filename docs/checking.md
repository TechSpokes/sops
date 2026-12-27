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
wait keys and aggregates. A finding has one of two statuses.

| Status | Meaning | From 1.2.0 | In 1.0.0 and 1.1.0 |
| --- | --- | --- | --- |
| `incompatible` | No value can fit | Compile error with source line | Listed |
| `runtime` | Depends on the data | Listed | Listed |

`compile` in [plan.mjs](../tools/plan.mjs) returns the list next to the
bundle. `compilePlan` returns the bundle alone. A `runtime` finding is not a
defect. It is a place where bad data ends a run after earlier calls may have
completed, so tighten the schema where you can.

### Exact rules

Since 1.2.0 these rules decide which workflows compile, so every
implementation must apply them as written. A stricter or a cleverer check
would accept different documents. Whatever the rules do not call
`incompatible` compiles, and is listed as `runtime` unless it is proven.

**Reading a schema.** Follow `$ref` to any resource, anchor or JSON Pointer in
the lock until a schema without `$ref` remains. Annotations may stand next to
it. With other keywords the schema counts as unknown. The annotations are
exactly `$id`, `$schema`, `$anchor`, `$comment`, `$defs`, `title`,
`description`, `default`, `deprecated`, `examples`, `readOnly` and
`writeOnly`. An object is closed if it has `additionalProperties: false` and
no `patternProperties`. The types are the `type` keyword, or else the type of
`const`, or else those of the `enum` values. A whole number is an integer, and
an integer is a number. A source with `anyOf` or `oneOf` is compared once for
each alternative. A finding is `incompatible` only if every alternative has
one that is.

**Reading a path.** Start from the [scope of the
step](outcomes.md#scope-of-a-step), where every object is closed. Take the
first rule that applies to the next key.

1. With `anyOf` or `oneOf` read each alternative. The key cannot exist if it
   cannot exist in any of them. It is optional if it cannot exist in some.
2. A key in `properties` exists if the types include `object`. It is optional
   unless `required` names it and `object` is the only type.
3. Without any type the key is unknown.
4. The key cannot exist if the types do not include `array`, and the object is
   closed or the types do not include `object`.
5. Otherwise the key is unknown. This covers every index into a list.

Nothing further is checked below a key that is unknown or cannot exist.

**Comparing with the target.** Take the first rule that applies.

1. The same `$ref` on both sides is proven.
2. A target of `false` or without a common type is a `TYPE_MISMATCH`.
3. Two lists are compared by `items`. In this rule and the next, `type` must
   be exactly the string `array` or `object` on both sides. Any finding
   becomes one `CHECK_ITEMS`, because the list may be empty. This needs a
   target with no keywords other than `type`, `items` and annotations, and a
   source without `prefixItems`.
4. Two objects are compared by field. This needs `properties` in the source
   and a target with no keywords other than `type`, `properties`, `required`,
   a boolean `additionalProperties` and annotations.
5. Anything else is proven if the target only names types and they include
   every type of the source. If not, it is `CHECK_SCHEMA`. Drop `minimum` and
   `maximum` from the target first if the source has a `const` or limits
   within them.

A finding inside a field that the source may leave out is always `runtime`.

A literal has exactly the fields and values that are written. An object in a
binding is closed, all its fields are required, and each is compared at its
own location. Both branches of a `choose` must fit.

| Code | `incompatible` | `runtime` |
| --- | --- | --- |
| `TYPE_MISMATCH` | No common type | See above |
| `MISSING_PATH` | The path cannot exist | |
| `OPTIONAL_PATH`, `CHECK_PATH` | | The path is optional, or nothing describes it |
| `MISSING_PROPERTY` | A closed source lacks a required field | See above |
| `EXTRA_PROPERTY` | A closed target gets a field that is always present | The field is optional |
| `OPTIONAL_PROPERTY`, `CHECK_PROPERTY` | | A required field is optional in the source, or an open source leaves it undescribed |
| `CHECK_ITEMS`, `CHECK_SCHEMA` | | Rules 3 and 5 |
| `UNLOCKED_SCHEMA` | The lock has no such schema | |
| `CHECK_STATE` | | A loop result may not fit as the next input |
| `MISSING_ERROR_EDGE` | A declared error has no `error` edge | |
| `UNKNOWN_CASE`, `INCOMPLETE_ROUTE` | See below | |
| `INVALID_BUSINESS_KEY`, `INVALID_RECONCILE` | A [write contract](writes.md) contradicts itself | As `CHECK_BUSINESS_KEY`, `CHECK_RECONCILE` |

**Known sets.** A `route` knows its possible values if its schema, after
following `$ref`, has a string `const`, an `enum` of strings only, or
`anyOf` or `oneOf` in which every alternative is a known set. A case outside
the set is an `UNKNOWN_CASE`. Without `else`, a set that is not known or not
covered is an `INCOMPLETE_ROUTE`.

[checking.json](../conformance/checking.json) has a case for each rule, a
rejected document for each code and the scope after each kind of step. The
codes for contracts are in [writes.json](../conformance/writes.json) and
[checks.json](../conformance/checks.json). Regenerate it with
`node tools/checking-example.mjs`.

## Warnings

| Code | What it points at | What to do |
| --- | --- | --- |
| `CONSTANT_DECISION` | A decision on a literal | Remove the decision or read a value |
| `SAME_TARGET` | All edges of a step lead to one step and nothing reads which was taken | Handle the edges separately, or read the outcome |
| `UNCHECKED_COLLECT` | A `collect` result is returned or written although no decision looked for failed members | Check the members, then decide |
| `APPROVAL_SUBJECT` | A result returned after an approval was not in its subject | Approve what you return |
| `WRITE_IN_REQUIRE_ALL` | A stopped join over writes, where [timing decides which had started](outcomes.md#several-failures-in-one-join) | Read the member list and undo, or use `collect` |
| `NO_BUSINESS_KEY` | A write in a 1.2.0 workflow without a [business key](writes.md) | Declare `businessKey` in the contract |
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
