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

### URI interoperability

- Retrieval keys are normalized HTTPS URLs. IDs additionally accept [UUID URNs](https://www.rfc-editor.org/rfc/rfc9562) in lowercase hyphenated form. Use absolute targets or fragment-only references under a UUID base. A reverse-DNS alias is not a registered [URN namespace](https://www.rfc-editor.org/rfc/rfc8141).
- The HTTPS profile uses the Node URL parser after restricting paths to ASCII unreserved characters, slash and colon. Normalize host case, default port, dot segments and percent-encoded unreserved characters. Preserve path case. Reject credentials, network-path references, encoded separators, queries and fragments in IDs. Lock entries must already be canonical. This is a limited [RFC 3986](https://www.rfc-editor.org/rfc/rfc3986) profile.
- Walk schema-bearing keywords only. Resolve each nested ID against its nearest resource, even inside a list of schemas. Reserve every canonical ID across the entire package before compilation. Reject collisions even for identical bodies. Anchors share the nearest resource's scope. Data in examples and constants never registers resources.
- Accept empty fragments, named anchors and simple ASCII JSON Pointer fragments including ~0 and ~1. Reject malformed escapes, percent-encoded fragments and the single slash pointer because the pinned compiler treats it as an empty fragment. A future profile can widen this subset with portable vectors.

## Resolution and bundling

1. Validate the lock shape, then check top-level identities in declaration order. Visit imports depth first from the entry. Reject back edges in this graph. Recursive schema references are legal and do not create package imports.
2. Require the exact retrieval key in the supplied catalog. Verify bytes, parse UTF-8 JSON, check the root dialect and identity. Work on a copy with an absolute root ID and explicit dialect. Never mutate the source bytes.
3. Normalize relative IDs and reference targets to absolute form on the copies. For separate validation, register all documents before compiling the entry. For [bundling](https://json-schema.org/understanding-json-schema/structuring#bundling), put those same resources under a fresh wrapper's $defs and reference the entry by identity. Serialize and reload the bundle, registering each embedded resource separately. Direct wrapper compilation in the pinned validator can overflow the stack when a resource root delegates to its own definitions. The tests cover the reload path and make no claim about arbitrary third-party loaders.
4. Compare acceptance of the same inputs. The anonymous order document resolves a sibling fragment. The line document comes from a mirror but its own ID controls the nested parts/code.json base. Its child array refers back to the line definition. An invalid child code must therefore fail in both modes.

## Diagnostics and limits

Run `npm ci --ignore-scripts` once. Run `node --test test/resources.test.mjs` offline. The [helper](../tools/offline-resources.mjs) reports the first error as a stable code followed by a location, resource key or reference. Tests assert codes rather than localized validator text.

- INVALID_LOCK and INVALID_URI cover document structure and URL normalization.
- DUPLICATE_ALIAS, DUPLICATE_ID, MISSING_IMPORT, IMPORT_CYCLE and UNUSED_RESOURCE cover registration and closure.
- IMPORT_DEPTH and SCHEMA_DEPTH bound the helper to 64 simultaneously active imports and 64 nested schema edges. These are local runner limits. They do not bound total bytes, width or validator work. A schema edge is a keyword that holds a schema in the text of one document. `$defs` is one, a schema that is `true` or `false` counts, and no reference is followed. The error names the resource. A 1.2.0 workflow passes this limit first and then a second rule with the same code, which follows references from each payload and names the payloads. See [exact rules](checking.md#exact-rules).
- RETRIEVAL_DENIED means the catalog does not authorize the key. MISSING_RESOURCE means the key is allowed but unavailable.
- INTEGRITY_MISMATCH, INVALID_DOCUMENT, DIALECT_MISMATCH and IDENTITY_MISMATCH precede schema compilation.
- INVALID_ANCHOR, INVALID_FRAGMENT and UNSUPPORTED_DYNAMIC identify unsupported names or references. UNRESOLVED_REFERENCE and INVALID_SCHEMA classify missing targets and compilation failures.

Scope is trusted, finite JSON object schemas supported by the pinned strict validator. The helper uses ordinary JSON parsing and does not detect duplicate JSON member names. It checks resource identities and anchor targets before compiling the entry. Pointer evaluation is left to the compiler for reachable references. Imports govern package inclusion, not per-document access control. Dynamic references, other dialects, boolean roots, arbitrary untrusted bundles, production registries and network retrieval are outside this experiment.
