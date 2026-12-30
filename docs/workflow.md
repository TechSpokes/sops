# Versioned workflow documents

The [1.1 draft](advanced.md) adds decisions, waits, approvals, bounded calls,
named joins, partial failure and aggregation. The original 1.0 rules follow.

[S1](https://github.com/TechSpokes/sops/issues/19) defines an
acyclic request/reply profile. The [JSON Schema](../schemas/workflow/1.0.0.schema.json)
references the existing composition and binding grammars. Load all three
by canonical ID from local files. Deployment supplies the locked catalog,
payload resources, bindings and grants separately.

| Example | YAML | JSON |
| --- | --- | --- |
| Coffee shop | [Source](../examples/workflows/coffee-shop.yaml) | [Equivalent document](../examples/workflows/coffee-shop.json) |
| Repeated review | [Source](../examples/workflows/repeated-review.yaml) | [Equivalent document](../examples/workflows/repeated-review.json) |

## Reading a document

Use one provided operation per document and a named required slot per
contract URI and operation selection. The ID uses the composition profile's
restricted HTTPS spelling. Full URI resolution belongs to resource locking.
Use string versions, unique string keys, JSON-compatible YAML 1.2 values
and canonical safe decimal integers. Quote strings resembling numbers.
A 1.2.0 source takes [any number](engine.md#numbers).
The offline reader rejects tags, anchors, aliases and depth above 128.
Read JSON as the same YAML subset. Object declaration order has no meaning.

Start at the named step. A call binds input before dispatch. Follow success
with an available output or error for a declared business failure without
an output. An uncertain delivery requires reconciliation. A return binds
the provided result. A fail step selects a declared error and binds its payload.
Reject cycles, unreachable steps and reads lacking an output on every
incoming path. Graph checks supplement schema validation. The checker
does not infer payload compatibility or permission to invoke a service.

On a mapped call, input must evaluate to an array. Validate each member
against the item reference and the required operation input before dispatch.
Invoke once per source index, bounded by maxConcurrency. Apply the
[collection rules](collections.md) for requireAll. Success yields an
input-ordered array of outputs, including an empty array for zero inputs.
Failure exposes no partial success output. Actor names describe ownership.

## Migrating the examples

- Flatten the [draft coffee shop](../examples/coffee-shop.sops) call tree
  into named steps. Replace self jumps and returns with explicit edges.
  Use actor labels for ownership and slots for individual calls. Preserve
  both ticket requests. Map the draft payment failure to declined and
  other declared service failures to unavailable. This example returns
  the registration receipt instead of the original order context.
  Registration and preparation are individual operations. Their adapters
  must leave printing and delivery to the explicit downstream steps.
- Convert the [review graph](../examples/graphs/review.json) port names
  to required slots. Express repetition on the reviewer call with a typed
  item, concurrency four and requireAll. Carry title and ordered findings
  into assembly. Return its report or signal unresolved for follow-up.

Run `node --test test/workflow*.test.mjs` on Node 24 after installing the
locked dependencies. The reader reports code, file, line and column,
plus the source pointer when available. Parser failures can precede
pointer construction. These examples validate offline without dispatch.
