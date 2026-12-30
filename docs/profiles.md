# Execution compatibility 1.0.0

Check the [requirements and engine manifests](../schemas/profiles/1.0.0.schema.json)
before dispatch. The host authenticates the S2 plan bundle and supplies a
trusted requirements manifest pinned to its revision. Store the accepted
requirements alongside the execution. Require the exact supported version
1.0.0 for each profile in the closure. No version ranges or silent downgrade.

| Profile | Requires | Capability |
| --- | --- | --- |
| core | Always required | Typed calls, return, failure and branch selection |
| collections | core | Bounded iteration and ordered joins |
| durability | core | Atomic checkpoint, cancellation and uncertain effect recovery |
| messaging | durability | Correlation and deduplication across restart |
| human | durability | Revision-bound decisions |
| artifacts | durability | Staging and atomic publication |

Infer collections for any map. Add every explicit requirement and its
transitive prerequisites. The deployment author must explicitly select
durability for restart guarantees and declare capabilities outside S2's
acyclic call grammar. Extra advertised capabilities confer no authority.

All extensions in requirements are mandatory and require an exact name and
version match. Unknown profiles and fields fail closed. Only annotations
can be ignored and they must have no behavioral meaning. A changed
requirements manifest needs fresh admission even for the same plan revision.

A manifest names one version of each extension. An engine that supports
several versions has a manifest for each of them. The host presents the one
that fits the plan.

Each provided and consumed operation must fit a single advertised tuple of
interaction, effect, idempotency and cancellation. Never mix fields from
different tuples. The [preflight](../tools/profiles.mjs) returns the sorted
closure or rejects deployment. It cannot certify adapter behavior, grants,
catalog integrity or actual storage guarantees.

Run `node --test test/profiles.test.mjs` to exercise the [matrix](../examples/profiles/matrix.json)
and all 4,096 pairs of profile subsets for repeated review. Rows use the
shared engine unless overridden. Failures name the expected error code.
