# Portable plan draft

See [1.1 plan mapping and source navigation](advanced.md) for structured control flow.

[Schema](../schemas/plan/1.0.0.schema.json) and locked examples for the
[coffee shop](../examples/plans/coffee-shop.json) and
[repeated review](../examples/plans/repeated-review.json).

Compile the S1 document with a trusted catalog digest and resource lock.
Resolve all required slots by contract and operation, check locked payload
identities and verify item identity for mapped calls. Each node ID is the
authored step key within its workflow. Success and error edges target these
IDs. The source map retains owner and JSON Pointer separately. Validate a
received bundle by recomputing it from trusted inputs and comparing the
whole result. Shape validation alone cannot detect altered edges or locks.

For this profile, hash compact UTF-8 JSON with SHA-256, prefixed by sha256-.
Use ECMAScript JSON.stringify escaping and property order after recursively
sorting keys by UTF-16 code units (array-index keys enumerate numerically).
Sort nodes by ID, lock resources by alias and catalog entries by serialized
[contract, operation] pair. Preserve other array order. The catalog hash
covers the entire trusted catalog. The revision covers plan only, including
the lock and catalog digest. Actor and source locations are presentation.
These choices can invalidate a plan when an unused catalog operation changes.

Run `node --test test/*plan.test.mjs` after installing the locked dependencies.
The fixtures use synthetic object payloads. Runtime input checks, authority
and behavioral adapter conformance remain separate deployment gates.
