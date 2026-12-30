# Provider binding

[S7](https://github.com/TechSpokes/sops/issues/30) selects an implementation
for every distinct required slot in a trusted S2 plan. The
[binding schema](../schemas/provider-bindings/1.0.0.schema.json) reuses the
composition port. Compare the complete operation to the catalog selection,
including case, permission order, schemas and behavior.

The adapter name identifies a host capability. The implementation and
configuration digests pin immutable resources. A credential reference is an
opaque lookup name. Secret bytes stay with the host. A changed implementation
or configuration requires fresh deployment admission even for the same plan.

The [resolver](../tools/provider-bindings.mjs) accepts a synchronous host
grant predicate and returns detached choices. Only explicit approval grants
access. The caller must independently verify artifact bytes, supported
configuration, grants at invocation and behavioral conformance. Resolution
does not load executable code or contact providers.

Run `node --test test/provider-bindings.test.mjs`.

## Version 1.1.0

[Version 1.1.0](../schemas/provider-bindings/1.1.0.schema.json) accepts the
1.1.0 operation format and adds two things. Documents at 1.0.0 stay valid.

- `retry` on a provider binding, see [safe writes](writes.md#retry).
- `{ slot, operation, workflow }` binds a slot to a [child workflow](children.md)
  in the same package by its plan revision.

A provider bound to a write with a [reconcile operation](writes.md) must
offer both operations. A slot for a [pure check](checks.md) has no binding.

## Admission protocol

1. Use a freshly compiled, trusted plan. Slots are identified by their local
   name. Multiple calls to one slot share a selection. Two operations from
   the same implementation use two slots. Unused or duplicate bindings fail.
2. Select exactly one trusted registry entry by adapter name and immutable
   implementation digest. A release manifest may serve as the implementation
   bytes if it locks all executable dependencies. The registry authenticates
   those bytes independently. Compare the full port against exactly one
   registry operation with the same contract URI and case-sensitive name.
3. Verify SHA-256 over exact implementation, configuration and optional
   resource bytes. The latter two come from the deployment asset inventory.
   Supply detached configuration and resource bytes to the registry's
   synchronous validator. Reject unknown, incompatible or missing inputs.
4. Ask the host for explicit authorization of each complete binding including
   credential reference, permissions and resource pins. Use a side-effect-free
   predicate. Recheck grants before dispatch. A selection does not confer
   permission to read unrelated files or fetch remote resources.
5. Keep the approved choices and bytes immutable for that deployment.
   Credential rotation behind a stable lookup name is a host concern.
   Changing the name, configuration, selected release or asset changes
   the locked binding document and hence the deployment revision.

Use `admitProviders(bundle, document, { registry, assets, authorize })` for
the full check. The lower-level `resolveBindings` alone only checks selections
and the supplied predicate. The [fixture factory](../tools/provider-example.mjs)
constructs interchangeable bindings from a trusted sample catalog. Its
implementation bytes identify synthetic test doubles only.

Run `node --test test/provider*.test.mjs`. The [instrumented probe](../tools/probe.mjs)
detects a repeated write by a synthetic keyed provider. Hooks cannot witness
hidden side effects. Remote identity, authentication, rate limits and actual
delivery guarantees remain the responsibility of the deployment.
