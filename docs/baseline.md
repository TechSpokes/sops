# Planning draft audit

[Original snapshot](https://github.com/TechSpokes/sops/tree/62c14d6) · [Roadmap](roadmap.md) · [Repeated review](collections.md)

This audit covers the original [base definitions](../base.sops),
[archived guide](https://github.com/TechSpokes/sops/blob/62c14d6bb26c9d366a64f645a7a9c13dc4a300f7/docs/README.md)
and [coffee shop](../examples/coffee-shop.sops). For the migration that
followed, see the [versioned workflow examples](workflow.md#migrating-the-examples).

## Working vocabulary

An **actor** is responsible for a capability. An **action** is the business capability it exposes. An **operation** is an invocable contract member. A **step** describes one use in a procedure. An **invocation** is a logical occurrence of that step in an execution. An **attempt** is one try at fulfilling it. A **delivery** is a transmission of a request or result. Duplicate delivery alone creates no new invocation.

## Migration decisions to review

| Draft evidence | Consequence | Proposed migration |
| --- | --- | --- |
| Both files use unquoted `1.0` | Numeric parsing loses spelling | Require a string version. Keep language, contract and deployment versions separate. |
| Example imports `./base.sops` from examples/ | Document-relative resolution misses the root file | Resolve against the source URI. Migrate to `../base.sops` if retaining file imports. |
| Concept wrappers contain a nested schema | A reference to the wrapper can silently accept invalid data in permissive validators | Separate schema resources from metadata. Resolve the actual schema before validation. |
| Context extends another concept | Standard validation alone does not apply custom inheritance | Define composition explicitly and test inherited required fields. |
| Steps lack an exclusive primitive constraint | Empty or competing bodies may pass | Require a tagged variant and reject unknown control fields. |
| Cashier uses `_on_failure` while base declares `_on_error` | The failure edge can disappear | Migrate the spelling with a diagnostic. Separate a declined payment from a transport error. |
| Action entry can depend on first map key. Some actions directly contain `_terminate` | Reordering can change behavior and inline returns are underspecified | Require one explicit entry, delegation or leaf implementation. Validate all targets. |
| Calls are positional arrays of unconstrained length and use `$` | Missing arguments and ambiguous roots | Name the required capability, operation and input. Distinguish schema refs from runtime [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) reads. |
| Several OrderContext actions return an empty object | Result versus context mutation is unclear | Declare pass-through explicitly or return a smaller typed receipt. Check every exit. |
| Register and Barista both request a barista ticket | Potential duplicate real-world side effect | Confirm ownership before migrating. Do not silently drop either call. |
| A decision's nested conditions reuse cases requiring a target | A predicate can accidentally become a transition | Separate boolean predicates from ordered cases and require an explicit fallback. |

## Coffee shop trace

The intended success path starts at the order route, delegates to Cashier, validates payment, registers the order, prints receipts and tickets, prepares the beverage and delivers it. Register and Barista each call the ticket printer. The failure path should stop before registration. The sample payment action always succeeds, so exercise failure with a fixture. The diagram shows intent, not an interpreter result.

```mermaid
flowchart LR
  A[Order] --> B[Cashier]
  B --> C{Payment accepted?}
  C -->|No| D[Payment failed]
  C -->|Yes| E[Register and print]
  E --> F[Barista and ticket]
  F --> G[Server delivers]
```

## Verification scope

Run `npm ci --ignore-scripts` once with Node.js 24 and npm. Then `npm test` runs offline. The full suite uses built-in SQLite for subprocess recovery tests. The draft tests characterize historical weaknesses using an isolated schema and a permissive validator. They intentionally detect the old behavior. Keep the original snapshot as a fixture when migrating the live files. The collection tests check a proposed join rule independently of the draft. Neither suite is a complete SOPs validator.
