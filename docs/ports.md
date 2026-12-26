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
- A component provides a nonempty list of operations. Each (contract, operation) pair must be unique within that component. Named requirements select individual operations. Two slots can target the same component. In the example, model selects predict and audit selects record. Changing the provider kind leaves the workflow declarations intact.
- Compare input, output and typed error schema IDs plus interaction, permission set, cancellation, effects and idempotency. Exact equality is conservative. Inferring behavioral compatibility from identical payloads would admit a writer in a read-only slot.
- Reject duplicate catalog keys, unbound or unknown slots, incorrect providers, dependency cycles and unreachable components. Validate every provided operation, including those without callers.
- Treat permissions as declared requirements. Authorization and evidence of actual adapter behavior belong to the host and adapter conformance tests. The local checker returns a detached copy of the validated application and grants no invocation authority.

## Locked payloads and behavioral evidence

The host supplies a trusted catalog, application and [resource lock](../examples/ports/lock.json) with authorized bytes. Resolve the lock once using the [offline profile](resources.md). Every declared input, output and error must identify a resource in that closure. The example uses seven nested IDs in [one document](../examples/ports/payloads.json). Reject drift before binding. Compare IDs exactly even when two schemas have the same shape. Bind from a detached snapshot so editing the original declarations cannot redirect a checked slot.

Run `node --test test/ports.test.mjs` after installing the locked dependencies. The [probe](../tools/probe.mjs) exercises a fixture and an offline JSON transport double. Invalid inputs, missing grants, missing required keys and prior cancellation prevent dispatch. The host checks returned values and typed errors against locked schemas. An instrumented read must not write. The example's keyed record operation must replay the same receipt without a second write. The enclosing workflows declare writes because they include that operation.

The probe observes only effects routed through its hook. It cannot certify hidden I/O, enforce remote authorization or prove exactly-once delivery. A live adapter needs independent evidence under its real deployment policy. The request/reply profile excludes streams, production transports and automatic payload conversion. No endpoint, credential or live model is needed.
