# What remains before locking

Status: working list. Not part of the specification.

This list holds what is still open in the drafts, and what the example exposed.

## What the example exposed

The example file has steps, a context and operations for each of its
procedures. A small program played the engine: it read the file and followed
the steps as the drafts say. Each place where it could not go on is listed
here.

### What was missing in the example, not in the drafts

The example had no counter. The work of the server, "put the drink on the
counter", needed a thing that was not in the file.

The counter is now a unit with three procedures. It receives a drink, gives
back the drink with a given number, and says which drinks are waiting. The
server calls the counter and has no work of its own left to build.

A drink put on the counter in one run was taken in a later run. What the
counter keeps does not belong to a run.

The sentence that exposed the gap is in the operation draft: "What an
operation needs is in what it receives." An operation that needs something it
does not receive points to a thing that is missing from the model.

The file did not catch this by itself. The counter was hidden in a sentence
of an operation, and the check passed. The gap showed when the work had to be
built.

To look at in the same way:

| Point | Where it is written today |
| --- | --- |
| The register keeps the price list, the orders and the last number given | In the details of two operations of the register |
| The customer keeps the receipt between paying and collecting | In the details of an operation of the customer |
| The barista takes tickets in the order they arrive | In the details of an operation of the barista |

### Open: data that must outlive the runs

The counter has a procedure that stores drinks. Nothing in the file tells an
engine that the drinks must be stored somewhere that is not on the run. The
only sign is a sentence in an operation, which a person can read and an
engine cannot.

A schema describes the shape and the behaviour of a thing. It does not hold
the values of one instance, and it does not say where they are stored.

Direction, not yet written into the drafts or the example: a unit that must
keep something outside the context requires that from its environment. The
need bubbles up, or a unit provides the storage. The need is written where
the work is, as a step that says "store" or "retrieve the price list".

Dropped: a place outside the run that a step reads and writes. State is not
an address inside the run.

Tried on a copy in memory, with the price list only. Today the operation of
`coffee.price-order` receives an order and must return a price. The price
list is named only in its `details`, and the check reports nothing. With a
first step that calls `coffee.retrieve-price-list`, the check of the unit
document reports that the register asks for it, that the shop has no unit
wired to give it, and that the shop does not ask for it outside. With a unit
that provides it and a wire, the check reports nothing.

Seen in the same run: six of the twelve operations must return a value they
never receive. They are the price, the order number, the drink taken, the
drinks listed, the receipt held and the payment outcome. The first five are
kept from before the run. The last comes from the bank. The comparison is by
field name, so it is a hint for a reader and not a check.

To settle: where a procedure is written when no unit in the file executes
it. This is the case when the shop asks outside for its price list. Nothing
in the file then says what a price list looks like.

### What the drafts cannot say

| Point | Where it showed |
| --- | --- |
| A step that calls a procedure cannot route on what comes back. Routing takes a second step with its own operation. Two of the twelve operations only turn a value into a landing point | Step |
| How a run starts by itself. One unit depends on a procedure, and none of its own procedures calls it: the part where that unit decides to ask is written nowhere. The program played that part | Unit, procedure |

### What the drafts say wrongly

| Point | Proposed |
| --- | --- |
| The context draft checks the whole context when a procedure is entered. `data` is empty then, so any procedure whose `data` has a required member is refused at the door | On entry, check `authority` and `parameters`. At `end`, check the whole context |

### What the drafts do not say

| Point | What the test did |
| --- | --- |
| The authority of a triggered procedure | The authority of the step that triggered it |
| The run of a triggered procedure, and its place in the log | The same run. Its entry names the triggering step as parent |
| A member named in `writes` that does not come back | Nothing is written. `expects` decides whether that is accepted |
| An error in a triggered procedure | It reaches nobody. It is in the log only |

### A check on what a step reads

Agreed and written into the step draft. A step that reads a place that can
never hold anything is reported before any run. The check uses only `reads`, `writes`, `redirects` and the schema of the
context.

| Case | Reported before any run |
| --- | --- |
| The example as it is, 34 places read | Nothing |
| A place under `/data` that no step writes | Yes |
| A place under `/data` written only by a step that cannot run before | Yes |
| A place the schema of the context does not name | Yes |
| A place written on one branch only and read after both branches | No. At run time the schema in `passes` refuses it |

Not tried: following every path. It would report the last case, and it would
need the schema in `passes` to know whether the name is needed.

### What repeats

| Point | Count |
| --- | --- |
| A step that calls or triggers a procedure says nearly the same sentence as the interaction of its unit with that procedure | 11 of 11 |
| The example had to bring its own schemas for the context, `meta` and the error, because the specification gives none yet | 3 |

### What held

- Calls and triggers between units, decided by the wiring.
- An outcome of the business that ends a procedure normally, and a failure
  that climbs through three units with the address of the step where it
  happened.
- One run read from the log as one tree, each entry with its unit.
- A wrong request refused at the door, with every wrong field listed.
- The check that compares what a unit depends on with what its steps call. It
  found the one point above.
- No procedure had to stop and go on later. The waiting is carried by triggers
  and by a second request, tied by the number of the order.

`passes` and `expects` were written only on steps with an operation. On a step
that calls a procedure, the context of that procedure already checks both.

## Open in the drafts

| Document | Point |
| --- | --- |
| [Step](step.md) | Different procedures at the same time, waiting for all. Proposed: `calls` may be a list, joined like `each` |
| [Step](step.md) | A time limit on a step. Proposed: not now |
| [Context](context.md) | What `authority` holds |
| [Context](context.md) | How two contexts of the same procedure are told apart inside one run |
| [Context](context.md) | Whether an error that a step has handled stays in `meta.errors` |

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
| A marker that says which version of the specification a document follows | A reader must know what it is reading |
| What checks a document | The checks are tables in the drafts. Nothing runs them except scratch scripts. To settle: what checks a document, and when |

## The earlier test run

Two procedures in one unit: a count-down, and a procedure that calls it once
per item of a list. Six cases gave the expected result. It covered a loop, a
route and `each` with a concurrency, which the example does not use.
