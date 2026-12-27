# Repeated checklist review

For authoring, follow the [versioned workflow](../examples/workflows/repeated-review.yaml)
and [1.1 collection policies](advanced.md#steps-and-results).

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

## Execution rules for the offline profile

The [map model](../tools/map.mjs) uses a checked [operation binding](ports.md). Its caller supplies an execution and parent scope, evaluated member keys and an input snapshot. The model validates every item before dispatch. It derives the result's items reference from the bound operation. The caller retains the same locked schema catalog for interpreting that reference.

**Membership.** Freeze values and keys at admission. Use a nonempty string key when provided, otherwise the zero-based ordinal. Distinguish string keys from numeric ordinals. Scope includes run ID, parent occurrences and step name. The model serializes this tuple plus key as a JSON array. Neither attempt nor transport delivery changes the logical invocation. Empty maps finish immediately. A singleton still yields an array.

**Admission.** Dispatch in source order up to maxConcurrency (default one). Apply batched replies individually in recorded order. Missing replies remain outstanding. A trusted host can report a retryable typed error with confirmed absence of an effect (notStarted). Only then enqueue that member at the tail, up to maxAttempts including the first attempt (default one). An earlier attempt is stale. An identical terminal redelivery is a duplicate. Reject conflicts and unknown members. A lost reply can be explicitly recorded as unresolved without inventing a business error. Never retry an uncertain effect automatically.

**Join.** In requireAll mode a terminal failure stops new admissions. Drain issued work without publishing a partial array. In collect mode continue independent members. Emit one tagged result per position with kind success and value, error and declared code/value, cancelled and reason, or unresolved and reason. Derive this union from the bound success and error schemas. Preserve source order and nesting. Reading an unfinished join reports INCOMPLETE.

**Stop.** The host orders observations and explicit cancel or deadline signals. The first accepted stop wins. Preserve settled members, mark unissued or retry-queued work cancelled, and mark in-flight effects unresolved. Later observations on those closed slots return late and cannot overwrite the result. A stop after completion has no effect. A strict join reports a terminal error. A collecting join exposes the frozen outcomes. A signal alone cannot establish that a remote write stopped.

**Parallel branches.** A nonempty set of named branches uses the same scheduler. Dispatch eligible names in ASCII order and construct a closed result object keyed by name, each with its own operation schema. Names use a lowercase ASCII initial followed by letters or digits.

**Loop and aggregation.** The [aggregate model](../tools/aggregate.mjs) validates the initial state and each transition. Check a boolean completion predicate before every iteration, including at the bound. A false predicate at the bound yields exhausted with final state and iteration count. A zero bound performs no work. Flatten removes exactly one level of lists. Reduce folds in source order with a required validated seed, which is the empty result. Callbacks represent deterministic host operations for testing. They are never evaluated from authored text.

The [Open Workflow DSL](https://github.com/open-workflow-specification/specification/blob/main/dsl.md) distinguishes iteration from parallel subtasks. This supports separating an ordered homogeneous map from a named heterogeneous join. [AWS Inline Map](https://docs.aws.amazon.com/step-functions/latest/dg/state-map-inline.html) permits a retry on the map itself to repeat successful members too. This model retries an individual member. Importers must preserve the original retry scope or flag the difference.

Run `node --test test/map.test.mjs test/collections.test.mjs` after installing the locked dependencies. The [basic vectors](../test/map.test.mjs) and [stress cases](../test/collections.test.mjs) cover all six three-item completion orders and a 10,000-item run. These rules describe recorded observations. Persistence and crash recovery remain separate concerns for [issue 6](https://github.com/TechSpokes/sops/issues/6).
