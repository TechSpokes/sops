# Offline resource locks

[Issue 2](https://github.com/TechSpokes/sops/issues/2) • Proposed profile 1.0.0 • [Lock schema](../schemas/resource-lock/1.0.0.schema.json) • [Example](../examples/resources/lock.json)

This experiment asks whether an author can move a multi-file schema between machines and bundle it without changing what it validates. The fixture uses synthetic order lines. The version identifies this lock format only. The example.org IDs are non-production identifiers.

## Three different references

| Expression | Owner | Meaning |
| --- | --- | --- |
| `imports: ["org.example.line"]` | Lock | Include a named dependency in the offline package |
| `"$ref": "line.json#/$defs/line"` | JSON Schema | Resolve a schema using the current resource base and fragment |
| `from: /steps/read/output/items/0` | Workflow | Select a value in an execution using [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) |

An import makes a document available. It does not merge its fields, grant authority to retrieve remote content or modify JSON Schema reference scope.

## Resource records

| Field | Decision |
| --- | --- |
| id | Unique canonical absolute URI without a fragment. A document with no root ID inherits the absolute retrieval URI. Otherwise resolve the root ID against retrieval and verify the result. |
| alias | Unique package-local reverse-DNS name. This naming convention does not prove ownership. Use distinct aliases to pin two releases. |
| retrieval | Absolute lookup key in a caller-supplied catalog. It may differ from the ID for a named document. The catalog holds bytes or a missing marker. No transport is invoked. |
| version | Opaque publisher revision. No range resolution or selection of latest. |
| dialect | Explicit JSON Schema 2020-12 dialect. An explicit root dialect must agree. |
| integrity | SHA-256 of exact source bytes as lowercase hexadecimal with a sha256- prefix. Check before parsing or rebasing. Even newline changes require a lock update. Trust in the lock is supplied separately. |
| imports | Ordered aliases of package dependencies. The reachable closure must exhaust the lock. |

The pilot uses normalized HTTPS URLs without credentials, queries or fragments for document IDs and retrieval keys. This simplifies relative references and works offline. Schema references can include fragments. The comparison model follows the Node URL implementation for this subset. General [RFC 3986](https://www.rfc-editor.org/rfc/rfc3986) equivalence and [RFC 8141](https://www.rfc-editor.org/rfc/rfc8141) URN bindings need separate vectors. A reverse-DNS alias is not a URN namespace.

## Resolution and bundling

1. Validate the lock shape, then check top-level identities in declaration order. Visit imports depth first from the entry. Reject back edges in this graph. Recursive schema references are legal and do not create package imports.
2. Require the exact retrieval key in the supplied catalog. Verify bytes, parse UTF-8 JSON, check the root dialect and identity. Work on a copy with an absolute root ID and explicit dialect. Never mutate the source bytes.
3. For separate validation, register all documents before compiling the entry. For bundled validation, put the same resources under a fresh wrapper's $defs and reference the entry by its identity. Preserve nested IDs and references following [JSON Schema bundling](https://json-schema.org/understanding-json-schema/structuring#bundling).
4. Compare acceptance of the same inputs. The anonymous order document resolves a sibling fragment. The line document comes from a mirror but its own ID controls the nested parts/code.json base. Its child array refers back to the line definition. An invalid child code must therefore fail in both modes.

## Diagnostics and limits

Run `npm ci --ignore-scripts` once. Run `node --test test/resources.test.mjs` offline. The [helper](../tools/offline-resources.mjs) reports the first error as a stable code followed by a location, resource key or reference. Tests assert codes rather than localized validator text.

- INVALID_LOCK and INVALID_URI cover document structure and URL normalization.
- DUPLICATE_ALIAS, DUPLICATE_ID, MISSING_IMPORT, IMPORT_CYCLE and UNUSED_RESOURCE cover registration and closure.
- RETRIEVAL_DENIED means the catalog does not authorize the key. MISSING_RESOURCE means the key is allowed but unavailable.
- INTEGRITY_MISMATCH, INVALID_DOCUMENT, DIALECT_MISMATCH and IDENTITY_MISMATCH precede schema compilation.
- UNRESOLVED_REFERENCE and INVALID_SCHEMA classify compilation failures.

Scope is trusted, finite JSON object schemas supported by the pinned strict validator. The helper uses ordinary JSON parsing and does not detect duplicate JSON member names. It checks declared root identities directly and delegates nested schema validation to the compiler. Imports govern package inclusion, not per-document access control. Dynamic references, other dialects, boolean roots, arbitrary untrusted bundles, production registries and network retrieval are outside this experiment.
