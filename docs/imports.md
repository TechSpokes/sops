# Import fidelity matrix 0.2.0

[Issue 7](https://github.com/TechSpokes/sops/issues/7) covers offline inspection. Ratings apply to the selected feature. **Exact** preserves the tested data. **Mapped** translates a supported subset. **Adapter required** retains a dependency on foreign behavior. **Unsupported** blocks translation. None of these ratings authorizes execution.

| Source and format key | Feature | Rating | Boundary |
| --- | --- | --- | --- |
| [JSON Schema 2020-12](https://json-schema.org/draft/2020-12) jsonschema | Object schema snapshot | Exact | Preserve source. Resolve and validate separately under the [offline profile](resources.md). |
| [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html) openapi | Explicit success responses | Mapped | Keep status, headers, media and payload alternatives. Ranges, default and referenced responses need an adapter. A 202 receipt does not imply completion. |
| [MCP 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) mcp | Tool without outputSchema | Adapter required | A tool with both schemas maps structurally. Preserve unknown permissions and effects. |
| [AsyncAPI 3.1.0](https://www.asyncapi.com/docs/reference/specification/v3.1.0) asyncapi | Selected correlation location | Mapped | Support header or payload followed by a slash-prefixed JSON Pointer. Other forms need an adapter. |
| [CloudEvents 1.0.2](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md) cloudevents | Event source and ID | Exact | specversion 1.0. Preserve the pair independently of the business request key. |
| [Arazzo 1.1.0](https://spec.openapis.org/arazzo/v1.1.0.html) arazzo | Selected runtime expression | Mapped or unsupported | Only a single ASCII identifier after $inputs. maps to an input read. Missing values fail. Other syntax is retained with a null binding. |
| [Open Workflow 1.0.3](https://github.com/open-workflow-specification/specification/blob/v1.0.3/dsl-reference.md) openworkflow | Selected expression | Adapter required | Preserve the expression and declared evaluation language (default jq). Do not execute it or guess its equivalence. |

## Selection and trust

The [probe](../tools/discovery.mjs) accepts local UTF-8 JSON bytes and a trusted selection with source URI and format. Select an HTTP operation by path and method, a tool by unique name in a host envelope containing protocolVersion and tools, or an expression by an explicit pointer. The host identifies expression positions. The examples include document fragments and assume upstream structural validation. This is neither a complete foreign validator nor an automatic scan of executable steps.

The host must inventory mandatory foreign extensions in required. Reject every nonempty list, the reserved x-sops-required marker with nonempty requirements anywhere in the profile, and required root JSON Schema vocabulary declarations. Unknown vendor fields alone cannot establish required semantics. Retain them in the source. Never fetch references or install a provider during discovery. The tests pass a report to the [composition checker](ports.md) and verify rejection without independent contract declarations.

## Correlation

The [inbox](../tools/correlation.mjs) belongs to one host-authenticated subscription, expected producer and type. Reserve distinct nonempty request IDs before accepting messages. Resolve the request key from transport headers or the event data. Deduplicate by the event source and ID. Identical redelivery is a duplicate. Different content or correlation for the same identity is a conflict. An unmatched reply cannot enroll a request. A fresh delivery after cancellation or completion is late. Retain closed keys for the lifetime of the inbox. Production retention, authentication and transactional delivery are host responsibilities.

## Round trips

Archive the original bytes with the report. Pin the source URI, version, pointer, dialect evidence, SHA-256 digest and transformation version independently. Restore by decoding the retained bytes, re-inspecting with the trusted selection and checking both the pinned origin and the complete report. A digest stored only alongside the archive cannot authenticate its origin. Preserve source access controls because the archive contains all original fields.

This proves byte restoration and deterministic reprojection for the supplied JSON examples. Projection alone cannot regenerate a full source document. Ordinary JSON parsing cannot preserve duplicate member semantics or arbitrary precision in the projected values. Native transport delivery, expression execution, YAML formatting conversion and lossless cross-format export are outside the profile.

Run `node --test test/discovery.test.mjs test/interoperability.test.mjs` after installing the locked dependencies. The [vectors](../test/interoperability.test.mjs) include all seven formats, byte and projection drift, rejected extensions and 10,000 reverse-order requests with duplicate and late delivery.
