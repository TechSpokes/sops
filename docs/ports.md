# Capability ports and composition

[Issue 3](https://github.com/TechSpokes/sops/issues/3) · [Draft schema](../schemas/composition/1.0.0.schema.json) · [Catalog](../examples/ports/contracts.json) · [Application](../examples/ports/orders.json)

This experiment checks a proposed application before any request is sent. The caller supplies an independent catalog of expected operations. The application supplies component declarations and bindings. No endpoint, credential or transport call is required.

```mermaid
flowchart LR
  A[Order review workflow] -->|classifier slot| B[Classification workflow]
  B -->|model slot| C[Technical inference]
  C -. composition choice .-> D[Fixture]
  C -. composition choice .-> E[Remote adapter]
```

The customer asks for an order report. The nested classification workflow returns a business category. It can obtain a prediction through an inference port. The classification workflow owns the future mapping between order data and inference inputs. A prediction alone is not a classification decision.

## Rules under test

- Identify each operation by the pair of its versioned contract URI and case-sensitive local name. Component and slot names are local. Identical operation names from different contracts must not collide.
- A component provides one operation in this first profile. Named requirements select operations from the catalog. Bindings connect each component's slots to providers. Switching the model component from fixture to remote preserves the workflow declarations.
- Compare input, output and typed error schema IDs plus interaction, permission set, cancellation, effects and idempotency. Exact equality is conservative. Inferring behavioral compatibility from identical payloads would admit a writer in a read-only slot.
- Reject duplicate catalog keys, unbound or unknown slots, incorrect providers, dependency cycles and unreachable components. Operation data references are illustrative external IDs. This composition check compares identities only.
- Treat permissions as declared requirements. Authorization and evidence of actual adapter behavior belong to the host and adapter conformance tests. The local checker returns a detached copy of the validated application and grants no invocation authority.

## Review questions

Should a versioned port group several operations? How should a host supply verified schemas from the [resource lock](resources.md) and report compatibility for different IDs? What evidence proves cancellation and idempotency for an actual implementation? Which guarantees can safely vary by deployment?

Run `node --test test/ports.test.mjs` after installing the locked development dependencies. The fixtures cover request/reply declarations only. No live adapter, AI service or workflow interpreter is invoked.
