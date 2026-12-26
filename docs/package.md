# Portable package identity draft

[S6](https://github.com/TechSpokes/sops/issues/29) starts with a
[manifest](../schemas/package/1.0.0.schema.json) and a detached map of exact
file bytes. The manifest itself sits outside the map. One workflow, catalog,
dependency document, requirements document and binding document are required.
Include at least one payload and any number of additional assets.

Hash the compact UTF-8 JSON array `["sops.package","1.0.0",planRevision,entries]`
with SHA-256 and prefix the lowercase hex digest with `sha256-`. Each entry
is `[path,role,integrity]` sorted by ascending ASCII path. Hash original bytes
without newline conversion. Moving the root preserves identity. Changing a
file, relative path or role changes it even when the compiled plan is unchanged.

The caller supplies the independently compiled S2 revision and compares the
result with a trusted deployment pin. Preserve that pin for active runs.
The [checker](../tools/package.mjs) covers inventory and identity only.
Filesystem isolation, duplicate detection before map construction, content
validation and profile admission remain separate. Keep credentials outside
packages. Run `node --test test/package.test.mjs`.
