# Data bindings and path availability

[Issue 5](https://github.com/TechSpokes/sops/issues/5) · [Analysis helper](../tools/bindings.mjs) · [Executable examples](../test/bindings.test.mjs)

This experiment asks whether a named output exists on every route to a reader. The input is a normalized graph of mutually exclusive paths. It is an intermediate representation for testing, not new authoring syntax.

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

The static pass checks producer availability for reads under /steps/{name}/output and allows reads under /input. It does not prove a specific field exists. The runtime leaf evaluator reads a literal value or follows a [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) against a caller-supplied context. An absent key produces MISSING_VALUE. Explicit null is data. Diagnostics carry a code and a JSON Pointer to the binding or graph location.

Run `node --test test/bindings.test.mjs` after installing the locked dependencies. Next work includes a binding schema, object and array construction, scoped map captures, projections, conditional return types and compatibility checks using locked schemas. The graph helper assumes structurally well-formed step records.
