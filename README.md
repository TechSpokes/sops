# SOPs • Portable workflows

SOPs defines how to describe a workflow in YAML or JSON, bind its operations
to providers and replay recorded outcomes. This repository contains the
**draft specification**, JSON Schemas, executable examples and offline
conformance tools. Applications supply a compatible engine, durable
storage and provider adapters.

## Version 2.0, draft

[SOPs 2.0](docs/v2/README.md) describes a whole system in one file: its
parts and what each gives and asks for, what happens in what order, and each
piece of work that someone must build. A program checks the file and says what
nobody provides, before anything is built.

```sh
node tools/v2/check.mjs examples/v2/refund/sops.yaml
node tools/v2/describe.mjs examples/v2/refund/sops.yaml
```

It is another format than the workflows below, which stay as they are. See
the [four examples](docs/v2/examples.md).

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

The [reader](tools/workflow.mjs) validates the document structure, control
flow and availability of step outputs. Resolving the operation catalog,
checking provider compatibility and running the workflow are separate steps.

## Follow the data

In [repeated review](examples/workflows/repeated-review.yaml), the workflow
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
| [Coffee shop](examples/workflows/coffee-shop.yaml) | Calls, payment failure and explicit returns | [1.0.0 plan](examples/plans/coffee-shop.json) |
| [Repeated review](examples/workflows/repeated-review.yaml) | Typed items, concurrency and ordered assembly | [1.0.0 plan](examples/plans/repeated-review.json) |
| [Advanced workflow](examples/workflows/advanced.yaml) | Decisions, waits, approvals, loops, parallel calls and aggregation | [1.1.0 plan](examples/plans/advanced.json) and [diagrams](docs/advanced-views.md) |
| [Support request](examples/support/workflow.yaml) | Routes, error codes, provider faults and a shared handler | [1.2.0 plan](examples/support/plan.json) and [diagrams](docs/support-views.md) |
| [Orders](examples/orders/workflow.yaml) | Standard checks, business keys and a child workflow with an approval | [1.2.0 plan](examples/orders/plan.json) |

## Design rules

1. **A decision selects an edge by exact key.** `decide` reads an existing
   boolean and `route` a string. Neither computes.
2. **Analysis is a separate step.** Call an operation that returns a boolean,
   then decide on it.
3. **Non-deterministic work lives in operations.** Each answer is recorded
   once. Replay reads the record.
4. **Branching uses flat named edges.** There are no nested blocks.
5. **Large data travels by reference.** Pass identifiers and digests.

See [each rule with an example](docs/rules.md) and what is not offered.

## Choose your next step

- **Author a workflow.** Start with the [1.0 grammar](docs/workflow.md),
  then use [1.1 control flow](docs/advanced.md) when needed. The original
  `base.sops` and actor-based `.sops` files are [historical examples](docs/baseline.md).
- **Build an application.** Read the [package](docs/package.md) and
  [provider binding](docs/provider-bindings.md) formats. Keep credentials
  and authorization in the host. Check the [execution profiles](docs/profiles.md)
  before dispatch.
- **Implement an engine.** Check [profile requirements](docs/profiles.md)
  and run the [locked offline distribution](docs/expanded.md). The suite
  version is independent of the workflow and package schema versions.
- **Explore the design.** Browse the [documentation index](docs/README.md)
  for schemas, reference behavior, portability experiments and migration notes.
