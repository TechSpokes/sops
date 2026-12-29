# Open points, thought through

Status: proposals. Nothing in this document is agreed. What is agreed is in
the other documents.

Each proposal answers a point listed under "Not settled" in a draft, or a gap
found while checking the drafts against each other.

## One rule for every extension

The [unit](unit.md) document already says it: "Its `schema` defines the object
it is." The same sentence holds for every extension of a concept. No extension
gives `schema` another meaning.

Two consequences:

- The specification owes one base object for each extension. The table lists
  them.
- A written `schema` narrows the base object. The schema of a context fixes
  the shape of `parameters` and `data`. An absent `schema` means the base
  object.

| Thing | Its object holds, besides the keys of a concept | Taken from its position when not written |
| --- | --- | --- |
| Unit | `procedures`, `provides`, `depends`, `triggers`, `units`, `wiring` | Nothing |
| Interaction | `unit`, `relation`, `procedure` | `id`, `name`, `unit`, `relation` |
| Wire | `procedure`, `unit` | `id`, `name` |
| Procedure | `steps`, `context` | Nothing |
| Step | See [Step](#step) | `id`, `name` |
| Operation | `receives`, `returns` | `id`, `name`, `receives`, `returns` |
| Context | `authority`, `parameters`, `data`, `meta` | `id`, `name` |

### What the rule exposed

| Finding | Proposal |
| --- | --- |
| A concept's `name` is unique among concepts. Every procedure has a `start`, an `end` and an `error` | The `name` of a step is taken from its position when not written, as an interaction's is: `<procedure name> <step key>` |
| A concept has a `definition`. `end` and `error` mean the same in every procedure | They take a standard definition when written empty. Any other step without a definition is reported |
| "Procedure" has two definitions. The unit document: what a unit can be asked to carry out, done by code. The procedure draft: a workflow with three required steps | Both hold if `steps` is optional. See [Procedure](#procedure) |
| The unit document uses "does", "carries out" and "executes" for one thing | One word: "does". The unit document is locked and was not touched |

## Operation

**The line moves by one notch.** The specification describes the operation.
It does not hold the implementation. The description is what an agent receives.

**One operation per step, written inside its step.** A shared list of
operations is not needed: work that several steps reuse is a procedure, and a
procedure is already written once and called by id.

**The operation object stands alone.** It adds two keys to those of a concept:

| Key | Holds | When not written |
| --- | --- | --- |
| `receives` | The schema of the data it receives | The `passes` of its step |
| `returns` | The schema of the data it returns | The `expects` of its step. For a step that routes, a schema that allows only its `redirects` |
| `id` | Its address | The address of its step, a dot, `operation` |
| `name` | Its name | `<step name> operation` |

What the author writes, inside the step:

```yaml
decrement:
  definition: Reduces the number by one.
  reads:  { number: /data/number }
  writes: { number: /data/number }
  redirects: [check]
  passes:  { $ref: 'schemas.yaml#/components/schemas/NumberIn' }
  expects: { $ref: 'schemas.yaml#/components/schemas/NumberOut' }
  operation:
    definition: Returns the number it receives, less one.
    details: The number never goes below zero. Given zero, the operation fails.
```

What the agent receives:

```yaml
id: org.example.count-down.decrement.operation
name: Count down decrement operation
definition: Returns the number it receives, less one.
details: The number never goes below zero. Given zero, the operation fails.
receives: { $ref: 'schemas.yaml#/components/schemas/NumberIn' }
returns:  { $ref: 'schemas.yaml#/components/schemas/NumberOut' }
```

**Two definitions, two readers.** The `definition` of the step says what the
slot is for in the procedure. The `definition` of the operation says what the
work is. `details` holds the rules and the reasons the implementer needs.

**What an operation may use.** What it needs is in what it receives. Work that
reaches outside its unit is a procedure, and the step calls it. Otherwise the
relationship is written nowhere.

## Step

How a step gets its work done:

| The step has | The work is done by | The step waits |
| --- | --- | --- |
| `operation` | An implementation | Yes |
| `calls` | A procedure | Yes |
| `triggers` | A procedure | No |
| None of them | Nothing. What the step reads is what comes back | |

| Point | Proposal | Why |
| --- | --- | --- |
| How data moves between the context and the operation. Not written anywhere today | `reads` and `writes` are maps: a name and its place. The step passes an object with one member per name in `reads`. What comes back is an object, and each member named in `writes` is written at its place | With one place the move is obvious. With two it is not. Names are the smallest mapping, and they are what the operation sees |
| How an engine tells a step that transforms from one that routes | One landing point: it transforms. Several: it routes | It follows from the two rules already written |
| A step with no operation and no call | What it passes is what comes back | Moving a value from one place to another then needs no code |
| What a step that routes writes | The landing point, at the one place it names | Agreed in principle. This gives it a form |
| Whether a step that routes writes `expects` | No | What must come back is one of its `redirects` |
| What is passed does not match `passes` | A fourth case of the error exit. With `each`, every item is checked before the first call, and the error lists every wrong item | The error states everything that is wrong |
| What comes back from a called procedure | Its `data` | What the step passes becomes `parameters`. `data` is the other half |
| A step that triggers | `triggers` holds the id of the procedure. What it passes becomes the `parameters`. Nothing comes back. It has one landing point and no `expects`. It takes the error exit only if the asking did not work | Nothing returned, nothing to route on |
| Different procedures at the same time, waiting for all | `calls` may be a list. All receive what the step passes. What comes back is a list in the order written. Any failure takes the error exit | The same join rule as `each`. It can wait |
| A time limit on a step | Not now | A retry is already a loop through the error exit |

With maps, the two contracts of a step read like this:

```yaml
review:
  reads:  { request: /data/request, limit: /parameters/limit }
  writes: { review: /data/review }
```

The step passes `{ request, limit }`. What comes back holds `review`. The step
writes it at `/data/review`.

## Procedure

| Point | Proposal | Why |
| --- | --- | --- |
| Where steps are written | `steps`, a map of step key to step | Keys are unique by construction |
| Whether `steps` is required | Optional. A procedure without `steps` is not written out | The unit document allows a procedure with only `id`, `name` and `definition` |
| A procedure without `steps` that a unit of the system does | The procedure itself is what must be implemented. It receives its `parameters` and returns its `data` | To its implementer it looks like an operation |
| What a procedure accepts and gives back | `context` names the context it runs on. The schema of that context holds the shape of `parameters` and of `data` | The calling step says what it passes and expects. The called procedure must say its side |
| What `start`, `end` and `error` hold | `start` is an ordinary step with a reserved key. `end` and `error` have no operation, no call and no landing point | They are the two ways a procedure returns |
| How reads and writes of the steps combine | The union of the places | It is information, not a rule |
| Writing outside `/data` | A step writes under `/data` only | `authority`, `parameters` and `meta` belong to the start and to the system |

A procedure, written out:

```yaml
id: org.example.count-down
name: Count down
definition: Reduces a number by one until it reaches zero.
context: { schema: { $ref: 'schemas.yaml#/components/schemas/CountDownContext' } }
steps:
  start:
    definition: Takes the number given at the start.
    reads:  { number: /parameters/number }
    writes: { number: /data/number }
    redirects: [check]
  check:
    definition: Decides whether to go on.
    reads: { number: /data/number }
    redirects: [decrement, end]
    operation:
      definition: Returns `decrement` when the number is above zero, and `end` when it is zero.
  decrement:
    definition: Reduces the number by one.
    reads:  { number: /data/number }
    writes: { number: /data/number }
    redirects: [check]
    operation:
      definition: Returns the number it receives, less one.
  end: {}
  error: {}
```

## Context

| Point | Proposal | Why |
| --- | --- | --- |
| Which context a procedure runs on | One context for each procedure, not for each unit. Its id is the id of the procedure, a dot, `context`. No step is named `context` | `parameters` differ from one procedure to the next. One schema for a whole unit cannot say what one procedure accepts |
| How `data` is organized | The schema of the context decides. The specification adds no rule | The schema decides |
| What `data` holds at the start | An empty object | A step fills it. A step with no operation can copy from `parameters` |
| When the context is checked against its schema | When the procedure is entered, and at `end` | In between, `data` is being built |
| What an error holds | The names of [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457): `title`, `detail`, `instance`, and `errors`, a list where each item has a `pointer` and a `detail` | A standard, as OpenTelemetry is for the log. Its own example lists every wrong field with a JSON Pointer |
| Where an error goes | It is added to `meta.errors`. A step that handles errors reads it there | The array is already agreed |
| Which step the run is at | `meta.step` | It is current state. With it, a run can stop and go on later |
| The run id in a called procedure | The same | One run is one trace |
| `input` instead of `parameters` | Keep `parameters` and `data` | They are the words in use |

An error, with these names:

```yaml
title: What came back does not match expects
instance: org.example.count-down.decrement
errors:
  - { pointer: '#/number', detail: must be >= 0 }
  - { pointer: '#/note', detail: must be string }
```

## Waiting

No new kind of step is needed.

- **A person.** A person is a unit. An approval is a procedure the step calls.
  The call lasts as long as it lasts.
- **Something outside.** It arrives as a request for a procedure the unit
  provides. That starts another run. The two runs are tied by an identifier
  of the business, which is in `data`.

What it needs is `meta.step`, so that a run can stop and go on.

## Log

| Point | Proposal | Why |
| --- | --- | --- |
| Required or optional | An engine that conforms writes it | It is the evidence that what was built was executed |
| `name` of an entry | The address of the step or the id of the procedure | A step key alone is not unique |
| Attributes | None required. Values passed, returned or written are optional, by log level | What an entry must tell is already in its keys |
| Order when clocks disagree | Left to the engine | Steps of one procedure run one after the other |
| Large or sensitive values | Not in an entry unless the log level asks for them | OWASP: exclude sensitive data |
| Cutting a long log | By run, then by procedure | A run is a trace. A procedure is a subtree |

## Unit

| Point | Proposal | Why |
| --- | --- | --- |
| `depends` written or derived | Written, and checked against what the steps call | An interaction carries a `definition` and `details` that cannot be derived. A unit can have no steps written |
| `triggers` of a unit | The same: written, and checked against what the steps trigger | Same reason |

## The test run

A small interpreter was written to follow only the rules, on two procedures:
a count-down, and a procedure that calls it once per item of a list. Six cases
were run: a loop, a route, a call per item two at a time, an implementation
that returns two wrong fields, an implementation that returns an unknown
landing point, and a list with two wrong items.

All six gave the expected result. The interpreter needed 10 rules that are in
the drafts and 12 that are not. The 12 are the proposals above:

1. `data` is empty when a procedure is entered.
2. The context is checked against its schema when the procedure is entered.
3. `meta` says which step the run is at.
4. One landing point means the step transforms. Several mean it routes.
5. The step passes an object with one member per name in `reads`.
6. A step with no operation and no call returns what it passes.
7. Each member named in `writes` is written at its place.
8. A step that routes writes the landing point at the place it names.
9. A called procedure belongs to the same run.
10. What comes back from a called procedure is its `data`.
11. An error is added to `meta.errors`.
12. What is passed is checked against `passes`, every item before the first
    call.

The run did not cover `triggers`, wiring between units, a run that stops and
goes on, or the log.

## Order of decisions

Four decisions carry most of the others:

1. An operation is written inside its step, one for each step.
2. `reads` and `writes` are maps of a name to a place.
3. A procedure names its context, one context for each procedure.
4. `steps` is a map on the procedure, and it is optional.
