# SOPs documentation

This page is the index of versions 1.0, 1.1 and 1.2: one workflow, written as
steps and compiled to a plan. [Version 2.0](v2/README.md) is a draft of
another format, which describes a whole system so that it can be checked and
built. It has its own pages under `v2`.

For a first workflow, open [repeated review](../examples/workflows/repeated-review.yaml)
next to its [compiled plan](../examples/plans/repeated-review.json).
Follow `start` to `review`, then compare the bindings on `assemble`
with the results available on each incoming edge.

## Authoring

| Question | Read | Inspect |
| --- | --- | --- |
| Which rules shape the grammar, and what is not offered? | [Design rules](rules.md) | [Tested examples](../test/rules.test.mjs) |
| What can a workflow provide and call? | [Workflow 1.0](workflow.md) | [Schema](../schemas/workflow/1.0.0.schema.json) |
| How do I read input, transform values and reference earlier outputs? | [Bindings and availability](bindings.md) | [Binding schema](../schemas/binding/1.0.0.schema.json) |
| How do I branch, wait for a signal, request approval or collect partial results? | [Workflow 1.1](advanced.md) | [Schema](../schemas/workflow/1.1.0.schema.json) and [source](../examples/workflows/advanced.yaml) |
| How do I read an error, route by a key or react to a provider fault? | [Workflow 1.2](outcomes.md) | [Schema](../schemas/workflow/1.2.0.schema.json) and [source](../examples/support/workflow.yaml) |
| How do I compare two values? | [Standard checks](checks.md) | [Contract](../contracts/checks/1.json) |
| How do I keep a write from happening twice? | [Safe writes](writes.md) | [Orders catalog](../examples/orders/catalog.json) |
| How does one workflow call another? | [Child workflows](children.md) | [Parent](../examples/orders/workflow.yaml) and [child](../examples/orders/review.yaml) |
| Which parts of my workflow are weak? | [Checks before the first run](checking.md) | [Reports of the examples](../conformance/reports.json) |
| How do I test the logic without providers? | [Scripted tests and exploration](testing.md) | [Example scripts](../examples/scripts) |
| Where does a diagram node come from? | [Diagram generation](diagrams.md) | [Advanced views and source links](advanced-views.md) |

Use `schemaVersion` as a string. All workflow versions use explicit
`provides`, `requires`, `start` and `steps`. An actor label describes
ownership. The host decides whether a caller can perform an operation.
The outer graph is acyclic. Use a mapped call for array items or a bounded
1.1 loop for successive states.

## Engines, hosts and providers

| Question | Read | Inspect |
| --- | --- | --- |
| What does an engine do where a workflow or an answer is wrong? | [Rules for an engine of 1.2.0](engine.md) | [Checking vectors](../conformance/checking.json) |
| What must an engine pass to claim 1.2? | [What an engine must pass](vectors.md) | [Vector files](../conformance) |
| Can a running execution move to a corrected workflow? | [Moving a running execution](migration.md) | [Vectors](../conformance/migrations.json) |
| How do I write a provider in TypeScript? | [Types for providers](types.md) | [Handler](../examples/orders/charge.mts) |

## From source to execution

1. **Resolve resources.** Verify [identities and locks](resources.md)
   against trusted local bytes. Distinguish a schema reference from a
   binding that reads a value at runtime.
2. **Compile.** Resolve required slots against the catalog and build a
   [portable plan](plans.md). Keep the source map and plan revision.
   [Check](checking.md) bindings, warnings and endings.
3. **Prepare a deployment.** Pin the [package](package.md), including
   its [provider bindings](provider-bindings.md). Changing an implementation
   can change the deployment while leaving the plan revision intact.
4. **Admit the workflow.** Check the engine's [profiles](profiles.md)
   and extension versions. A 1.1.0 or 1.2.0 plan requires the `org.sops.workflow`
   extension at the same version. Profiles and signals use 1.0.0. Package,
   bindings and history use 1.0.0, or 1.1.0 for the additions described on
   their pages. Verify grants and provider compatibility before dispatch.
5. **Execute and recover.** Use the [checkpoint protocol](execution.md)
   and [execution history](history.md). Commit a claim before dispatch.
   Preserve occurrence identity across retries. Use a [trace](trace.md) to
   see which path a run took and which values decided it. Resume with the
   pinned plan and deployment. The host supplies authenticated signals and receipts.

Choose a runtime and storage adapter appropriate for your deployment.
The [tested compatibility matrix](expanded.md#tested-compatibility-matrix)
lists the profiles required by each synthetic package.

## Verification

- [1.1.0 conformance distribution](expanded.md) covers deployment and
  provider compatibility, recovery and replay. Verify the detached
  [manifest pin](../conformance/expanded.lock.json) from a trusted checkout
  before running the standalone consumer. The reference report has 120 cases.
- [Generated workflows](generated.md) run random documents under several
  completion orders. Another implementation can run the same cases.
- [1.0.0 conformance distribution](distribution.md) preserves the original
  28 members for existing consumers.
- [Rust and TypeScript parity](../conformance/README.md) exercises a
  narrower set of transition decisions. Its 13,600 cases do not establish
  complete engine equivalence.

## Earlier designs and interoperability experiments

The [original actor specification](https://github.com/TechSpokes/sops/blob/62c14d6bb26c9d366a64f645a7a9c13dc4a300f7/docs/README.md)
describes the historical `.sops` syntax. Consult the [draft audit](baseline.md)
and [migration example](workflow.md#migrating-the-examples) when reading
those files. New workflows use the versioned schemas above.

The [research roadmap](roadmap.md) links the initial studies of
[ports](ports.md), [collections](collections.md), [write recovery](recovery.md)
and [import fidelity](imports.md). Their intermediate representations and
provisional syntax document design decisions. For supported source forms,
use the workflow grammar for your chosen version.
