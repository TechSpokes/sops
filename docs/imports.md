# Import fidelity matrix 0.1.0

[Issue 7](https://github.com/TechSpokes/sops/issues/7) tracks this exploratory profile. Ratings apply to individual features, never to an entire specification. **Exact** preserves the tested meaning. **Mapped** records a documented translation. **Adapter required** retains a dependency on foreign behavior. **Unsupported** blocks use. Only the OpenAPI and MCP discovery rows have executable probes here.

| Source | Feature | Proposed treatment | Evidence or open question |
| --- | --- | --- | --- |
| [JSON Schema 2020-12](https://json-schema.org/draft/2020-12) | Locked resource identity | Exact within the [offline subset](resources.md) | Check re-import against original bytes and scope |
| [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html) | Explicit HTTP success statuses | Mapped to ordered status and media alternatives | Keep 200, 202 and 204 distinct. Preserve headers and other response data in the source snapshot. |
| [MCP 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) | Tool without outputSchema | Adapter required for a typed result | Do not infer a result contract from prose or example data |
| [AsyncAPI 3.1.0](https://www.asyncapi.com/docs/reference/specification/v3.1.0) | Correlated asynchronous reply | Adapter required | Test correlation location and late responses |
| [CloudEvents 1.0](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md) | Event source and ID | Exact pair | Distinguish duplicate delivery from business correlation |
| [Arazzo 1.1.0](https://spec.openapis.org/arazzo/v1.1.0.html) | An unevaluated foreign expression | Unsupported | Reject until evaluation equivalence is demonstrated |
| [Open Workflow](https://github.com/open-workflow-specification/specification/blob/main/dsl.md) | Parallel branches and iteration | Adapter required | Pin a release and compare output order, cancellation and retry scope |

## Discovery boundary

The [probe](../tools/discovery.mjs) accepts a local JSON byte sequence, a caller-supplied source URI and an operation or tool selection. It never follows references, invokes a server or installs a binding. The required extension list comes from the host. This profile supports none. A trusted host must independently verify source authority, payload dialect, effect guarantees and permissions before [composition](ports.md).

The report records the original byte digest, source pointer, format version, dialect evidence, transform version and unresolved semantics. The digest identifies the inspected input. It cannot establish trust. Retain the original bytes for re-import. This projection intentionally cannot recreate a complete document or resolve schema-level dialect overrides. A mapped response list alone cannot establish that an accepted asynchronous job has completed.

Run `node --test test/discovery.test.mjs` for the [synthetic cases](../test/discovery.test.mjs). Pending work includes asynchronous delivery fixtures, expression diagnostics, release-pinned mappings and round-trip tests.
