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

Answers pass the same schema checks as real ones, so a script cannot supply
something the contract forbids. A step without an answer fails the case.
`expect` compares only the fields you list. `step` is the step that ended the
run. For a terminated run, `code`, `value` and `fault` belong to the error.

Calls start as early as allowed and finish in position order. List names in
`order` to finish those first. A failed case prints the path it took.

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

| Flag | Meaning |
| --- | --- |
| `ORDER_DEPENDENT` | The same answers ended differently in another order. Expected in some 1.0 and 1.1 joins, a defect since 1.2 |
| `EVALUATION_FAULT` | A value was missing or had the wrong type during a run |
| `STUCK`, `RUN_LIMIT` | The run could not continue or exceeded 10,000 steps |

Each flag includes the answers that led to it. The number of runs grows
quickly with parallel members, so keep sample inputs to two or three items.
After `--max-runs` runs for one input, 2,000 by default, the explorer adds as
many random runs and prints the seed. `complete` is then false. Pass the same
`--seed` to repeat the report.
