# Standard checks

A workflow cannot compute, so "is the amount over 100" is a call. For a few
common questions no provider is needed. The [checks contract](../contracts/checks/1.json)
defines operations that every engine for workflow 1.2.0 evaluates itself.

```yaml
compare:
  call: limit
  input: { object: { value: { from: /input/amount }, than: { value: 100 } } }
  success: large
large:
  decide: { from: /steps/compare/output/result }
  then: review
  else: charge
```

`requires` binds the slot like any other operation. These operations declare
no error, so the step needs no `error` edge.

| Operation | `result` is true when |
| --- | --- |
| `integerGreaterThan` | `value` is greater than `than` |
| `integerAtLeast` | `value` is greater than or equal to `than` |
| `integerEquals` | Both are the same integer |
| `stringEquals` | Both have the same code units. No trimming, case folding or normalization |
| `isEmpty` | `value` is a string, array or object of length zero |

Integers are limited to -9007199254740991 through 9007199254740991. Any
other input ends the run with the evaluation fault `INVALID_BINDING_RESULT`,
like a wrong input to any call. The [schemas](../schemas/checks/1.0.0.schema.json)
state the exact shapes.

## Pure operations

The contract uses `effects: pure`, a value added by the
[1.1.0 operation format](../schemas/composition/1.1.0.schema.json). It means
that the output depends only on the input.

- The engine evaluates a pure call while it folds the history. There is no
  claim, no delivery and no event. The step appears in a [trace](trace.md)
  like any other.
- Replay computes the result again.
- In a `map` or `parallel` step pure members are complete at once and do not
  count towards `maxConcurrency`. Other members are claimed as usual.
- A provider binding for a pure slot is rejected with `PURE_OPERATION`. Leave
  the slot out of a composition too.

Only the published operations can be pure. The compiler compares the catalog
entry and the digest of the locked schemas with the published files, and
reports `UNKNOWN_PURE_OPERATION` otherwise. A workflow cannot declare itself
pure. The set is frozen. More operations need a new contract version.

## Use it

Copy the five entries into the catalog and add the schema file to the
[resource lock](resources.md). `published` in [checks.mjs](../tools/checks.mjs)
is the lock entry. See the [orders example](../examples/orders).

[checks.json](../conformance/checks.json) has results for each operation with
boundary values, inputs that must be rejected, and runs with their trace. They
include checks beside calls that fail, are collected or are cancelled.
