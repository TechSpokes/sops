# Portable package identity

[S6](https://github.com/TechSpokes/sops/issues/29) defines a
[manifest](../schemas/package/1.0.0.schema.json) and a detached map of exact
file bytes. The manifest itself sits outside the map. One workflow, catalog,
dependency document, requirements document and binding document are required.
Include at least one payload and any number of additional assets.

Hash the compact UTF-8 JSON array `["sops.package","1.0.0",planRevision,entries]`
with SHA-256 and prefix the lowercase hex digest with `sha256-`. Each entry
is `[path,role,integrity]` sorted by ascending ASCII path. Hash original bytes
without newline conversion. Moving the root preserves identity. Changing a
file, relative path or role changes it even when the compiled plan is unchanged.

## Offline loading

Stage the package in a private, immutable directory. Place the manifest at
`package.json` and all other files at their declared relative paths. Paths
use lowercase ASCII segments and an optional final extension. Reject device
names, traversal, case aliases, duplicate paths, links and non-regular files.
The reference loader limits the tree to 4,096 entries, 32 levels and 64 MiB.
It assumes a trusted parent and no concurrent writers during the read.
Do not unpack untrusted archives directly into a live deployment directory.

1. Supply an authenticated deployment digest independently. Never accept a
   digest derived solely from the submitted package as authority.
2. Call `readPackage(root)` and then `preparePackage(snapshot, trustedRevision, engine)`.
   Verify the exact inventory and original byte digests before interpreting
   members. Structured files are UTF-8 JSON except the S1 workflow, which also
   accepts YAML. Reject duplicate keys. Resolve each S2 lock entry by its
   payload digest exactly once. Use the existing locked compiler, check
   the plan revision and apply S4 profile admission.
3. Pass the returned bundle, binding document and digest-indexed assets to
   provider admission. The host supplies the independent registry and grants.
   This is a separate required check before dispatch. Credentials belong in
   the host. A prompt or configuration is an asset, and its digest is bound
   in the selection document.
4. Save the verified bytes, requirements, choices and both revisions for
   each admitted run. Install upgrades under new pins. Resume against the
   original snapshot even after a default deployment changes. Reject missing
   snapshots. Keep prior versions until their retention obligations expire.

## Several workflows

[Package 1.1.0](../schemas/package/1.1.0.schema.json) holds a workflow and
the [children](children.md) it calls. Version 1.0.0 stays valid for a single
workflow.

- `workflows` maps a name to the compiled plan revision of each workflow, and
  `entry` names the one that a caller starts.
- `workflow`, `requirements` and `bindings` files carry the name they belong
  to in the field `workflow`. Each workflow needs all three. Catalog,
  dependencies and payloads are shared.
- One file with the role `composition` holds a
  [composition 1.1.0](../schemas/composition/1.1.0.schema.json). Its workflow
  components use the names from `workflows`.

Hash `["sops.package","1.1.0",entry,plans,entries]`. `plans` is the list of
`[name,planRevision]` sorted by name. Each entry is
`[path,role,integrity,workflow]` with `null` where no workflow is named,
sorted by path.

Each workflow of a package has its own plan revision. A binding names a
child by its revision, and so does the header of a run, so two names with one
revision could not be told apart. Preparation rejects them with
`AMBIGUOUS_WORKFLOW` and the names.

Preparation runs the [composition checker](ports.md) with the locked catalog.
It then compares the composition with the compiled plans. What a component
provides, what it requires and the workflow each slot is bound to must match,
or it reports `COMPOSITION_MISMATCH`. A chain of more than 8 workflows is
rejected with `WORKFLOW_DEPTH`. Call provider admission once per workflow and
pass the plans of the package as `workflows`.

## Reproduction

The [fixture builder](../tools/package-example.mjs) materializes two complete
packages from existing examples with synthetic bindings. Expected digests
are fixed independently in the [loader tests](../test/package-load.test.mjs).
Run `node --test test/package*.test.mjs` to check both compiled plans after
relocation, mutations to every member, invalid locks, links, roles, paths,
identity drift and unsupported requirements. The low-level
`deploymentRevision` helper alone checks inventory and computes identity.
It cannot grant execution authority.
