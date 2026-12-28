# What an engine must pass

An engine may claim workflow and plan 1.2.0 when it gives the stored
result for every case of the files below. They come on top of the
[1.1.0 distribution](expanded.md) and the
[generated workflows](generated.md). The files are in `conformance/`.
Every case is synthetic and needs no provider.

A run is a `history` with its `payloads` and either `expected`, the result
of a replay, or `error`, the code with which a replay refuses it. A payload
is JSON text under its digest. A plan is stored compiled under `plans`, or
as a `document` to compile.

| File | What it proves | Shape |
| --- | --- | --- |
| [outcomes.json](../conformance/outcomes.json) | [Workflow 1.2](outcomes.md): outcomes, routes, provider faults and the failure that decides a join | `plans` by name, `runs` with result and `trace`, `rejections` with a document and its code |
| [checking.json](../conformance/checking.json) | The [exact rules](checking.md#exact-rules), [evaluation faults](engine.md#evaluation-faults) and the [depth of a value](engine.md#depth-of-a-value) | `bindings`, `combines` and `sets` have a case for each rule. `rejections` has a document for each code with every finding, and `schemas` a workflow for each schema that is refused or runs. `scopes` has the scope after each kind of step. `faults` and `levels` have runs over `lock`, `resource` and `catalog`. In `levels`, `expected` is JSON text |
| [sizes.json](../conformance/sizes.json) | The [size of a value](engine.md#size-of-a-value) and [numbers](engine.md#numbers) | `measures` has values as they arrive with their canonical text, digest and bytes. `runs` use the lock, resource and catalog of `checking.json`. A large payload is `{before, fill, after}`: the text `before`, the letter `a` `fill` times, then `after`. `numbers` has a `document` with a `lock`, `resource` and `catalog` of its own and six `runs`: fractions that pass through an input, a binding, an answer and a replay, with the `result` they give, two for `multipleOf`, a text that cannot be read, a whole number of more digits than a double holds and a key that is written twice |
| [checks.json](../conformance/checks.json) | The [standard checks](checks.md) | `results` for each operation at its boundaries and with fractions, `invalidInputs`, `runs` with their trace, `rejections` |
| [writes.json](../conformance/writes.json) | [Safe writes](writes.md) and [what an answer proves](engine.md#what-an-answer-proves) | `reports` with the event each one gives, `retry` with the cases of the rule, `runs` and `open`, `answers` with what is recorded for each kind of operation and reason, `effects` and `rejections` with documents that do not compile, `forged` with histories that a replay refuses |
| [children.json](../conformance/children.json) | [Child workflows](children.md) | `runs` has the `parent` and its `children` for each outcome, `open` a pair in the middle of the wait, `foreign` another run under the ID of the child, `cancelledWaits`, and `compositions` that do and do not fit the plans |
| [migrations.json](../conformance/migrations.json) | [Moving a running execution](migration.md) | `cases` have a record, the plans `from` and `to` by name and the verdict in `expected`, one for each reason. `deployment` is the deployment of the move, and `bindings` what both deployments bind. `moved` is a run that finished after its move. `trees` has four `runs` of a parent and its children, what the `deployments` bind, `admissions` with their reasons, the `headers` that do and do not fit `delivery`, and `refused` records with `check` and `error` |
| [traces.json](../conformance/traces.json) | The [trace](trace.md) | `advanced` has entries and text for the five released 1.1 histories, `recorded` runs with recorded transitions, `overtaken` a trace `before` a cancellation request and after it, `rejections` the changes that a replay refuses |
| [scripts.json](../conformance/scripts.json) | [Scripted tests and exploration](testing.md) | `scripts` has the result of each case and the report of the explorer for every example script, `changed` scripts that go wrong, `texts` script files that are refused as written |
| [reports.json](../conformance/reports.json) | [Checks before the first run](checking.md) | The findings for each example workflow |

In `refused` of `migrations.json` the check is `replay`, `audit` or
`child`. With `child` an entry holds a `parent` and a `child`: each of the
two replays and passes the audit by itself, and the
[audit of the child](migration.md#a-child-and-its-parent) refuses the pair.
The deployment revisions there are labels, the digest of a name.

Each file is written by a tool and never by hand.

| Files | Regenerate with |
| --- | --- |
| `outcomes.json` | `node tools/support-example.mjs` |
| `checking.json` | `node tools/checking-example.mjs` |
| `sizes.json` | `node tools/size-example.mjs` |
| `checks.json`, `writes.json`, `children.json` | `node tools/orders-example.mjs` |
| `migrations.json` | `node tools/migration-example.mjs` |
| `traces.json` | `node tools/advanced-example.mjs` |
| `scripts.json` | `node tools/scripts-example.mjs` |
| `reports.json` | `node tools/check.mjs --examples` |
