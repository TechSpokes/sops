# What remains before locking

Status: working list. Not part of the specification.

The proposals that were here are now in the drafts. This list holds what is
still open.

## Open in the drafts

| Document | Point |
| --- | --- |
| [Step](step.md) | Different procedures at the same time, waiting for all. Proposed: `calls` may be a list, joined like `each` |
| [Step](step.md) | A time limit on a step. Proposed: not now |
| [Step](step.md), [Log](log.md) | Whether a triggered procedure belongs to the same run, and how its log entry is tied to the step that triggered it |
| [Context](context.md) | What `authority` holds |
| [Context](context.md) | How two contexts of the same procedure are told apart inside one run |
| [Context](context.md) | Whether an error that a step has handled stays in `meta.errors` |
| [Procedure](procedure.md) | How a run is started from outside the root |

## Changes the locked unit document would need

The [unit](unit.md) document is locked and was not touched.

| Change | Kind |
| --- | --- |
| One word, "executes", where it says "does", "carries out" and "executes" | Wording |
| "A unit that does a procedure executes code. How is not defined in this document." It is now defined in the procedure document | Wording |
| A procedure is written out "with at least `id`, `name` and `definition`". It now has `steps` as well | Addition |
| Two rows in its check: a step calls a procedure that its unit neither executes nor lists in `depends`; a `depends` that no step calls. The same for `triggers` | Addition |

## Not written yet

| Missing | Why it matters |
| --- | --- |
| The base objects as schemas: concept, unit, interaction, wire, procedure, step, operation, context, error, log entry | Everything is prose today. An engine reads schemas. `schema` on each thing refers to them |
| One complete example across several units, with steps, contexts and operations. The procedures of the example file have no steps yet | The drafts have been run on one unit only |
| A marker that says which version of the specification a document follows | A reader must know what it is reading |

## The test run

A small interpreter follows only the rules of the drafts, on two procedures in
one unit: a count-down, and a procedure that calls it once per item of a list.

Six cases gave the expected result: a loop, a route, a call per item two at a
time, an implementation that returns two wrong fields, an implementation that
returns an unknown landing point, and a list with two wrong items.

The run did not cover `triggers`, wiring between units, a run that stops and
goes on, or the log.
