# Repeated checklist review

Design experiment for [issue 4](https://github.com/TechSpokes/sops/issues/4). A reviewer checks each fictional packing requirement and returns one finding with zero or more citations. One logical call consumes one item. The map performs the repetition. This fragment uses provisional syntax.

```yaml
review:
  type: map
  source: { from: /input/requirements }
  key: { from: /item/id }
  maxConcurrency: 4
  failureMode: requireAll
  body:
    type: call
    requirement: reviewer
    operation: reviewRequirement
    input: { from: /item }
  next: assemble
  onError: unresolved
```

For a body returning Finding, derive the successful collection schema from that contract.

```yaml
type: array
items:
  $ref: https://schemas.example.org/finding/1.0.0
```

The example URI identifies the proposed business schema. The [fixture](../test/review.json) contains synthetic observations. For input A, B, C the last item completes first and B retries. Expect three ordered findings, four attempts and five deliveries, including one duplicate. Receiving A, B, B alone is incomplete even though the count matches.

| Construct | Proposed result |
| --- | --- |
| call | Preserve T, even when T is an array. |
| map | T[] in frozen input order. Concurrency one is sequential. Empty input yields [] unless forbidden by the input contract. |
| map with collect | Tagged outcome per input position. Require consumers to handle failure, cancellation and uncertain outcomes. |
| parallel | Named object with a schema per branch. Join by name. |
| loop | Declared final state with explicit bound and exhaustion outcome. |
| retry | Same logical result. Store attempts separately. |
| flatten or reduce | Explicit output contract and empty-input behavior. Keep nested arrays by default. |

Freeze membership before dispatch. Reject duplicate explicit keys. Otherwise identify entries by source ordinal, allowing equal values. Scope keys by execution, parent invocation, step and loop occurrence. Select only admitted attempts before joining. Reject unknown keys, ignore identical redelivery and quarantine conflicting terminal outcomes. Store individual results separately if needed. Expose paging explicitly to consumers that cannot take a complete array.

The small test oracle models only a require-all join on admitted successes. Open questions include stop versus drain on failure, stale results after cancellation, nested capture syntax, deadline behavior and simultaneous completion at restart. Test those before freezing syntax. See the [roadmap](roadmap.md).
