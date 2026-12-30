# SOPs documentation

The current version is **2.0**. Its pages start at [SOPs 2.0](v2/README.md).

The rest of this page is the index of versions 1.0, 1.1 and 1.2. They
describe one workflow, written as steps and compiled to a plan. They are
released and frozen: their pages, schemas, examples and tools stay as they
are, for those who use them. Version 2.0 is another format and does not
extend them.

## Try a workflow

Use Node.js 24 and npm from the repository root. Install the locked
dependencies, run the reference tests and check the generated diagrams.

```sh
npm ci --ignore-scripts
npm test
node tools/render-review.mjs --check
```

These checks use synthetic data. They require no API keys or running service.
To inspect one file, run this example from the root as an ES module.

```js
import { readFileSync } from 'node:fs'
import { readWorkflow } from './tools/workflow.mjs'

const file = 'examples/workflows/repeated-review.yaml'
const workflow = readWorkflow(readFileSync(file, 'utf8'), file)
console.log(workflow.start, Object.keys(workflow.steps))
```

The [reader](../tools/workflow.mjs) validates the document structure, control
flow and availability of step outputs. Resolving the operation catalog,
checking provider compatibility and running the workflow are separate steps.

## Follow the data

In [repeated review](../examples/workflows/repeated-review.yaml), the workflow
provides one operation, `reviewChecklist`. Two required slots identify
the reviewer and publisher. The first step reads an array from the input.

```yaml
review:
  actor: reviewer
  call: reviewer
  input: { from: /input/requirements }
  map:
    item: { $ref: https://schemas.example.org/requirement/1 }
    join: requireAll
    maxConcurrency: 4
  success: assemble
  error: unresolved
```

The host may process up to four items concurrently. With `requireAll`,
the next step receives findings in input order at `/steps/review/output`.
A declared operation error leads to `unresolved` after issued work settles.
An uncertain delivery requires reconciliation. Replay reads the recorded
outcomes without invoking the providers again.

| Workflow | What to inspect | Compiled example |
| --- | --- | --- |
| [Coffee shop](../examples/workflows/coffee-shop.yaml) | Calls, payment failure and explicit returns | [1.0.0 plan](../examples/plans/coffee-shop.json) |
| [Repeated review](../examples/workflows/repeated-review.yaml) | Typed items, concurrency and ordered assembly | [1.0.0 plan](../examples/plans/repeated-review.json) |
| [Advanced workflow](../examples/workflows/advanced.yaml) | Decisions, waits, approvals, loops, parallel calls and aggregation | [1.1.0 plan](../examples/plans/advanced.json) and [diagrams](advanced-views.md) |
| [Support request](../examples/support/workflow.yaml) | Routes, error codes, provider faults and a shared handler | [1.2.0 plan](../examples/support/plan.json) and [diagrams](support-views.md) |
| [Orders](../examples/orders/workflow.yaml) | Standard checks, business keys and a child workflow with an approval | [1.2.0 plan](../examples/orders/plan.json) |

## Design rules

1. **A decision selects an edge by exact key.** `decide` reads an existing
   boolean and `route` a string. Neither computes.
2. **Analysis is a separate step.** Call an operation that returns a boolean,
   then decide on it.
3. **Non-deterministic work lives in operations.** Each answer is recorded
   once. Replay reads the record.
4. **Branching uses flat named edges.** There are no nested blocks.
5. **Large data travels by reference.** Pass identifiers and digests.

See [each rule with an example](rules.md) and what is not offered.

## Choose your next step

- **Author a workflow.** Start with the [1.0 grammar](workflow.md),
  then use [1.1 control flow](advanced.md) when needed. The original
  `base.sops` and actor-based `.sops` files are [historical examples](baseline.md).
- **Build an application.** Read the [package](package.md) and
  [provider binding](provider-bindings.md) formats. Keep credentials
  and authorization in the host. Check the [execution profiles](profiles.md)
  before dispatch.
- **Implement an engine.** Check [profile requirements](profiles.md)
  and run the [locked offline distribution](expanded.md). The suite
  version is independent of the workflow and package schema versions.
- **Explore the design.** The tables below lead to the schemas, reference
  behavior, portability experiments and migration notes.

## A first workflow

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
