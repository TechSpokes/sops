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

## First executable slice

The [map model](../tools/map.mjs) uses a checked [operation binding](ports.md). Its caller supplies an execution and parent scope, evaluated member keys and an input snapshot. The model validates every item before dispatch. It derives the result's items reference from the bound operation. The caller retains the same locked schema catalog for interpreting that reference.

The model issues work in source order up to a positive concurrency limit. Missing replies leave slots outstanding. A trusted host may report a retryable error with confirmed absence of an effect. Only then can that member retry, up to maxAttempts including the initial attempt. Never infer absence of an effect from a timeout or accept a provider's unverified retry instruction. Earlier attempts become stale. A terminal failure stops new admissions. Already running members can report outcomes, but no partial success array is published.

The [Open Workflow DSL](https://github.com/open-workflow-specification/specification/blob/main/dsl.md) distinguishes iteration from parallel subtasks. This supports separating an ordered homogeneous map from a named heterogeneous join. [AWS Inline Map](https://docs.aws.amazon.com/step-functions/latest/dg/state-map-inline.html) permits a retry on the map itself to repeat successful members too. This model retries an individual member. Importers must preserve the original retry scope or flag the difference.

Run `node --test test/map.test.mjs` after installing the locked dependencies. The [vectors](../test/map.test.mjs) cover all six completion orders for three inputs and interleave a single retry with partial replies. This offline model does not dispatch real effects. Tagged collection outcomes, cancellation and deadlines, loop and reduction semantics, capture syntax and restart races remain open under [issue 4](https://github.com/TechSpokes/sops/issues/4).
