# Provider binding draft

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
