# Design rules

Five rules shape the workflow grammar. They keep a workflow readable, let
tools check every path before a run and let a record explain what happened.
Each example continues this header, so append one to the header to get a
complete document. The examples use the [1.1](advanced.md) and
[1.2](outcomes.md) grammars.

```yaml
id: https://example.org/workflows/orders/1
provides:
  contract: https://contracts.example.org/orders/1
  operation: handleOrder
  input: { $ref: https://schemas.example.org/order/1 }
  output: { $ref: https://schemas.example.org/result/1 }
  errors:
    unavailable: { $ref: https://schemas.example.org/unavailable/1 }
  interaction: requestReply
  permissions: []
  cancellation: cooperative
  effects: write
  idempotency: keyed
requires:
  limit: { contract: https://example.org/sops/contracts/checks/1, operation: integerGreaterThan }
  triage: { contract: https://contracts.example.org/triage/1, operation: assess }
  reserve: { contract: https://contracts.example.org/stock/1, operation: reserve }
  reorder: { contract: https://contracts.example.org/stock/1, operation: reorder }
  notify: { contract: https://contracts.example.org/messages/1, operation: notify }
  summarize: { contract: https://contracts.example.org/documents/1, operation: summarize }
```

## 1. A decision selects an edge by exact key

`decide` reads one boolean that already exists. True selects `then` and
false selects `else`. It never compares or converts. A missing value, a
number or the text `"true"` is an evaluation failure and selects no edge.

```yaml
schemaVersion: 1.1.0
start: route
steps:
  route:
    decide: { from: /input/express }
    then: courier
    else: post
  courier:
    return: { value: { method: courier } }
  post:
    return: { value: { method: post } }
```

`route` does the same with a string and a map of cases. A decision by yes or
no is the two-key case.

```yaml
schemaVersion: 1.2.0
start: route
steps:
  route:
    route: { from: /input/region }
    cases:
      north: courier
      south: post
    else: manual
  courier:
    return: { value: { method: courier } }
  post:
    return: { value: { method: post } }
  manual:
    return: { value: { method: manual } }
```

## 2. Analysis is a separate step

To branch on "amount over 100", call an operation that returns a boolean,
then `decide` on its output. The operation owns the comparison, and a reader
can see its answer in the [trace](trace.md).

For simple comparisons use the [standard checks](checks.md). The engine
evaluates them itself, without a provider.

```yaml
schemaVersion: 1.2.0
start: over
steps:
  over:
    call: limit
    input: { object: { value: { from: /input/amount }, than: { value: 100 } } }
    success: route
  route:
    decide: { from: /steps/over/output/result }
    then: declined
    else: done
  declined:
    return: { value: { accepted: false } }
  done:
    return: { value: { accepted: true } }
```

## 3. Non-deterministic work lives in operations

An AI model, a person or an external API may answer differently on each run.
Put that work behind a call, a wait or an approval. The host records each
answer once. Replay reads the record and never asks again. Given the same
recorded answers, a workflow must take the same path.

Here a model may assess the same message differently tomorrow. Replaying
today's run still takes today's edge.

```yaml
schemaVersion: 1.1.0
start: assess
steps:
  assess:
    call: triage
    input: { object: { message: { from: /input/message } } }
    success: route
    error: unavailable
  route:
    decide: { from: /steps/assess/output/urgent }
    then: today
    else: later
  today:
    return: { value: { queue: today } }
  later:
    return: { value: { queue: later } }
  unavailable:
    fail: unavailable
    payload: { value: { reason: no assessment } }
```

The record includes the order in which answers arrived. In 1.1 that order
can matter when members of one map or parallel step fail. The earliest
recorded failures decide [which members still start and how the run
ends](advanced.md#occurrences-signals-and-restart). Two runs with the same
answers in a different order can therefore end differently. Since 1.2 the
[failure at the lowest position](outcomes.md#several-failures-in-one-join)
decides, in any order. Replaying one record always gives the same result.

## 4. Branching uses flat named edges

Every step sits at the same level and names its successors. There are no
nested blocks. Paths can meet again by naming the same step, as `reserve`
and `reorder` do here. A step may read an output only if every path leading
to it provides that output.

```yaml
schemaVersion: 1.1.0
start: stock
steps:
  stock:
    decide: { from: /input/inStock }
    then: reserve
    else: reorder
  reserve:
    call: reserve
    input: { from: /input/item }
    success: confirm
    error: unavailable
  reorder:
    call: reorder
    input: { from: /input/item }
    success: confirm
    error: unavailable
  confirm:
    call: notify
    input: { from: /input/customer }
    success: done
    error: unavailable
  done:
    return: { from: /steps/confirm/output }
  unavailable:
    fail: unavailable
    payload: { value: { reason: order not placed } }
```

## 5. Large data travels by reference

Pass an identifier and a digest. Keep the document in storage that the
operations can reach. The digest lets an operation check that it read the
intended bytes. Records stay small, and the content stays out of them.

```yaml
schemaVersion: 1.1.0
start: summarize
steps:
  summarize:
    call: summarize
    input:
      object:
        document: { from: /input/document/id }
        digest: { from: /input/document/digest }
    success: done
    error: unavailable
  done:
    return:
      object:
        summary: { from: /steps/summarize/output/id }
        digest: { from: /steps/summarize/output/digest }
  unavailable:
    fail: unavailable
    payload: { value: { reason: document not summarized } }
```

## What is not offered

- **Expressions.** There are no operators, comparisons or functions in a
  workflow. [Bindings](bindings.md) copy, arrange and pick between existing
  values. An expression language would need identical results in every
  engine, and its intermediate answers would be missing from the record.
  Use a check step, as in rule 2.
- **Loops written as code.** An edge cannot lead back to an earlier step.
  Use the `map` step form to call an operation once per item of an array,
  which is frozen when the step starts. Use `loop` to repeat one call up to
  a limit written in the document. Every repetition then has a stable
  identity, and no run repeats forever.
- **Maps of targets supplied at runtime.** A step name is always written in
  the document. It cannot come from input, from an operation or from a
  lookup table passed as data. Tools need every target to find unreachable
  steps and missing outputs before the first run. The `map` step form is
  different. It takes its items at runtime, and its successors are fixed.

[The tests](../test/rules.test.mjs) read every example on this page and check
that the forms listed here are rejected.
