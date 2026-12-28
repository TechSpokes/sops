# Data bindings and path availability

[Issue 5](https://github.com/TechSpokes/sops/issues/5) · [Analysis helper](../tools/bindings.mjs) · [Executable examples](../test/bindings.test.mjs)

This offline profile separates graph availability, binding grammar and schema compatibility. Supply a normalized graph of mutually exclusive paths. The graph is an intermediate representation for testing.

```mermaid
flowchart LR
  load --> choose
  choose --> left
  choose --> right
  left --> finish
  right --> finish
```

At finish, the load output is guaranteed. Neither left nor right is guaranteed individually. To consume the chosen branch's result, define a common return contract or map each branch to an explicit shared value. A parallel join follows different rules because its branches are required together. See [collections](collections.md).

Each step has exits with a target and a boolean produces flag. Only edges that guarantee the source output add it to the available set. Take the intersection of incoming sets at each step. Even two edges from the same source may disagree. Terminal steps require an empty exit list. Reject unreachable steps, unknown destinations and cycles in this acyclic profile. A bounded loop can later appear as an atomic operation with an explicit exhaustion path.

The static pass checks producer availability for reads under /steps/{name}/output and allows reads under /input. It walks the actual step binding including captures and both conditional branches, in addition to legacy reads lists. It does not prove a specific field exists. Diagnostics carry a code and a [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) to the source location.

## Binding grammar

The [recursive schema](../schemas/binding/1.0.0.schema.json) accepts one tag per binding. Use JSON values. The local evaluator limits nesting to 128 document edges, including literal contents.

| Tag | Result |
| --- | --- |
| value | Detached literal, including null |
| from | Own-property pointer read. Missing keys fail with MISSING_VALUE. Only canonical decimal indexes select array members. |
| object / array | Construct each member in the incoming scope. Preserve nesting and order. |
| choose | Require a boolean when, statically check both then and else, evaluate only the selected branch. |
| project | Evaluate source and each named capture in the parent scope. For each member expose only item, index and explicit capture names. Preserve input order, duplicates and empty lists. |

```yaml
project:
  source: { from: /input/lines }
  capture:
    order: { from: /input/id }
  body:
    object:
      orderId: { from: /capture/order }
      code: { from: /item/code }
      position: { from: /index }
```

Nested projections must recapture outer values. Captures cannot access siblings. Invalid scope is rejected even for empty inputs. A projection transforms local data without scheduling effects.

## Compatibility decisions

Run analyze on the graph before calling [checker](../tools/compatibility.mjs) on each binding with its context schema and expected consumer schema. Supply the trusted resource lock and bytes for referenced payloads. Validate source data against its declared schema first. The proof assumes well-formed schemas and JSON data.

- **proven** covers references to the same locked schema, primitive inclusion (including integer to number), required field selection and simple homogeneous projections.
- **incompatible** rejects disjoint types, unregistered direct references or a conditional with an incompatible return, even if a particular input avoids that path.
- **runtime** requires checking the actual value against the target before dispatch. Examples include nullable to non-null, optional paths, narrower constraints and complex structural comparisons. Incompatible item types alone cannot reject an array that could be empty.

The [exact rules](checking.md#exact-rules) state when a binding is incompatible. Since workflow 1.2.0 that is a compile error. Diagnostics identify the binding expression and reason. Incompatibility takes precedence over runtime checks. The checker classifies compatibility, it does not dispatch or replace a runtime validator. Conservative results avoid pretending to decide arbitrary JSON Schema inclusion. Use `node --test test/bindings.test.mjs test/compatibility.test.mjs` for the [graph cases](../test/bindings.test.mjs) and [binding vectors](../test/compatibility.test.mjs).
