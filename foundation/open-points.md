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
| The customer keeps the receipt between paying and collecting | In the details of an operation of the customer |
| The barista takes tickets in the order they arrive | In the details of an operation of the barista |

### Data that must outlive the runs

Written into the example. A schema describes the shape and the behaviour of a
thing. It does not hold the values of one instance.

A unit that must keep something asks for it in a step. The register gets the
price list and the orders, and the counter gets the drinks, from a store unit
that the shop wires. The store has one procedure to retrieve and one to store
each thing it keeps. Its five operations are the only ones that reach a place
that outlives the run. The other operations of the register and the counter
work from what they receive.

Dropped: a place outside the run that a step reads and writes. State is not
an address inside the run.

| Case | Result |
| --- | --- |
| One order from payment to pickup | The drink is collected. The store gave the price list and kept the orders and the drinks |
| A drink put on the counter in one run and taken two runs later | Taken. No operation outside the store remembers anything |
| The same file without the store and its wires | Five findings: the register and the counter ask for procedures that no unit gives |
| Two orders recorded at the same moment | Both get number 1, and one order is lost |

Open: two procedures that get, change and store the same thing at the same
time. Nothing in the drafts says that a unit finishes one procedure before it
starts the next. Tried, not agreed: when every unit does, the two orders get
numbers 1 and 2. A unit that waits for a procedure which calls it back would
then wait for ever. "The barista takes tickets in the order they arrive" is
the same point.

Open: where a procedure is written when no unit in the file executes it. This
is the case when a root asks outside for what it keeps. Nothing in the file
then says what the kept thing looks like.

Seen while writing the store: a step cannot pass a fixed value. One procedure
that retrieves any kept thing by its name would need each step to pass that
name, and a step passes only what it reads from the context. So the store has
one procedure for each thing it keeps.

### What the drafts cannot say

| Point | Where it showed |
| --- | --- |
| A step that calls a procedure cannot route on what comes back. Routing takes a second step with its own operation. Two of the sixteen operations only turn a value into a landing point | Step |
| How a run starts by itself. One unit depends on a procedure, and none of its own procedures calls it: the part where that unit decides to ask is written nowhere. The program played that part | Unit, procedure |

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
| The example as it is, 43 places read | Nothing |
| A place under `/data` that no step writes | Yes |
| A place under `/data` written only by a step that cannot run before | Yes |
| A place the schema of the context does not name | Yes |
| A place written on one branch only and read after both branches | No. At run time the schema in `passes` refuses it |

Not tried: following every path. It would report the last case, and it would
need the schema in `passes` to know whether the name is needed.

### What repeats

| Point | Count |
| --- | --- |
| A step that calls or triggers a procedure says nearly the same sentence as the interaction of its unit with that procedure | 19 of 19 |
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
