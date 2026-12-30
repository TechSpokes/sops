# Step

A step is a slot in a [procedure](procedure.md). It asks for work and goes to
the next step.

A procedure is built of steps. The steps carry the logic of the procedure.

The `definition` of a step says what the slot is in the procedure, and what
kind of work happens there.

A step is an extension of a [concept](concept.md). It inherits `id`, `name`,
`definition`, `details` and `schema`.

Its `schema` defines the object it is: the step object.

## What it is for

A step keeps the order of the work apart from the work. The order, the data and
the ways out are in the document, where they can be read and checked. The code
of an operation holds none of them, so it can be built and replaced alone.

| To say | Write | Defined in |
| --- | --- | --- |
| This unit does a piece of work itself | `operation` | [Who does the work](#who-does-the-work) |
| Another procedure does it, and its answer is needed | `calls` | [Calls](#ask-for-a-procedure-and-wait-calls) |
| Another procedure does it, and nobody waits | `triggers` | [Triggers](#ask-for-a-procedure-and-do-not-wait-triggers) |
| Several different things at the same time | `calls` with a list | [Several procedures](#several-procedures-at-the-same-time) |
| The same thing for every item of a list | `each` | [Each](#once-for-every-item-of-a-list-each) |
| One of several ways is taken | Several `redirects` | [Transform or route](#transform-data-or-route-to-one-of-several-steps) |
| Something is repeated until it is good | `redirects` to an earlier step | [Procedure](procedure.md#how-procedure-step-and-operation-differ) |
| Do not wait for ever | `within` | [A limit on waiting](#a-limit-on-waiting-within) |
| When it does not work, do something about it | `error` | [The error exit](#the-error-exit-when-the-work-fails) |
| Only move a value | None of `operation`, `calls` and `triggers` | [Who does the work](#who-does-the-work) |

Two of these are often mixed up:

- Use `calls`, and not `triggers`, when a later step needs the answer or must know
  that it worked. With `triggers`, a failure reaches nobody: it is in the log only.
- Use `redirects`, and not `error`, for an outcome of the business. A refused card,
  an empty result and a "no" are data, and a decision follows. `error` is for the
  system not working.

## Words used on this page

| Term | Meaning |
| --- | --- |
| Operation | The work a step asks for. It receives data and returns data, or it fails. It is a [concept](operation.md) |
| Implementation | The code that does an operation. It is outside the specification |
| Landing point | A step of the same procedure where a step may go next |
| Error exit | The step where a step goes when the system did not work |

## The address of a step

A step is written in `steps` of its procedure, under its key. The key is
unique within the procedure. It contains no dot, and it is not `context`.

These keys are taken from the position of the step when they are not written:

| Key | Value |
| --- | --- |
| `id` | The id of its procedure, a dot, the key of the step: `org.example.count-down.check`. This is the address of the step |
| `name` | `<procedure name> <step key>` |

## What happens in a step

1. It reads from the [context](context.md).
2. It passes data to its work.
3. Data comes back, or the work fails.
4. If the system did not work, the step takes the error exit.
5. Otherwise the step writes what it declares into the context, and goes to a
   landing point.

A step is a wrapper of its work. The step says what goes in, what must come
back and where to go next.

## What a step reads, writes and leads to

| Key | Holds |
| --- | --- |
| `reads` | The places in the context the step reads, each under a name |
| `writes` | The places in the context the step writes, each under a name |
| `redirects` | The landing points of the step |
| `error` | The error exit of the step. Absent means the `error` step of the procedure |

A place is a JSON Pointer into the context. A step writes under `/data` only.

`redirects` is a plain list. It says where the step may go. It does not say
when.

Every step has an error exit. Whatever a step asks for may fail. A step that
names no error exit takes the `error` step of its procedure.

## What a step passes and expects

| Key | Holds |
| --- | --- |
| `passes` | The schema of the data the step passes |
| `expects` | The schema of the data the step requires back |

Both are references to schemas, written like the `schema` of a
[concept](concept.md).

A step is written against these two schemas, not against an implementation.
Any implementation that satisfies them can be hooked on the step.

When the work is a procedure written in the document, the schema of its
context says what it accepts and what it gives back. A procedure outside the
root has no context in the document. For it, `passes` and `expects` of the
step that asks are the only description of what goes out and what must come
back.

## How data moves

The step passes an object. It has one member for each name in `reads`, holding
what is at the place. When a place holds nothing, the step passes nothing for
that name. The schema in `passes`, or the implementation, refuses it when the
name is needed.

What comes back is an object. Each member named in `writes` is written at its
place. For a member that does not come back, nothing is written: what is at
the place stays. An object that is missing on the way to a place is created.
When something else is on the way, such as a text, the step takes its error
exit.

`null` is a value. It is passed and written like any other.

```yaml
review:
  reads:  { request: /data/request, limit: /parameters/limit }
  writes: { review: /data/review }
```

This step passes `{ request, limit }`. What comes back holds `review`. The
step writes it at `/data/review`.

## Who does the work

| The step has | The work is done by | The step waits |
| --- | --- | --- |
| `operation` | An implementation of the [operation](operation.md) | Yes |
| `calls` | A procedure, or several | Yes |
| `triggers` | A procedure | No |
| None of them | Nothing. What the step passes is what comes back | |

A step has at most one of `operation`, `calls` and `triggers`.

A step defines its [operation](operation.md), unless it calls or triggers a
procedure.

A step with none of them moves values from one place to another without code.
It cannot make a value. A fixed value, such as the reason of a refusal, is
what an operation returns.

## Transform data or route to one of several steps

| The step has | It | What comes back | The step then |
| --- | --- | --- | --- |
| One landing point | Transforms | Data | Goes to its landing point |
| Several landing points | Routes | One of its landing points | Goes there |

What comes back to a step that routes must be one of the values in `redirects`.
The step does not interpret it. The returned value is the landing point.

Only an operation returns a landing point. A step that routes has an
`operation`. A step that calls a procedure does not route: a second step
routes on what came back.

A step that routes does not write `expects`. It may name one place in `writes`.
The landing point is written there. The context then says where the run went.

A step that routes is a [decision](decisions.md).

## The error exit: when the work fails

A step takes the error exit when the system did not work:

- what it passes does not match `passes`;
- its work fails, or a procedure it called returns an error;
- what comes back does not match `expects`, or cannot be written at its place;
- what comes back to a step that routes is not one of its `redirects`;
- no answer came within the limit of the step.

The [error](context.md#what-an-error-holds) states everything that is wrong: what came back
and what was allowed, field by field.

A step has one error exit, for every kind of error. The step it leads to can
read the error and route on its kind:

```yaml
file:
  definition: The clerk has the answer filed and waits one minute at most.
  reads:  { answer: /data/answer }
  writes: { reference: /data/reference }
  redirects: [end]
  error: why
  within: PT1M
  calls: org.example.file-letter
why:
  definition: Decides what to do about a filing that did not work.
  reads: { errors: /meta/errors }
  redirects: [late, broken]
  operation:
    definition: Returns `late` when no answer came in time, and `broken` otherwise.
```

## A limit on waiting: `within`

| Key | Holds |
| --- | --- |
| `within` | How long the step waits for its work, as an [ISO 8601](https://www.iso.org/iso-8601-date-and-time-format.html) duration: `PT30S`, `PT1M`, `P3D` |

When the limit passes and no answer has come, the step takes the error exit.
The error has the type `time`.

The work is not undone. An answer that comes later is not used: nothing is
written, and nothing is kept from it.

With `each`, or with several procedures, the limit holds for all of them
together.

Without `within`, the step waits as long as its work takes. A step that
triggers does not wait, and a step with no work has nothing to wait for:
neither has `within`.

Waiting until a moment is not a limit. It is work: an operation that returns
when the moment has come.

## Once for every item of a list: `each`

A step may ask for its work once per item of a list.

| Key | Holds |
| --- | --- |
| `each` | The place of the list the step iterates on. It is one of the places in `reads` |
| `concurrency` | How many are asked for at the same time. Absent means 1. 0 means all at once |

Without `each`, the step asks once.

With `each`, the member read from that place holds one item per call. Every
item is checked against `passes` before the first call, and the error lists
every item that is wrong. A place that does not hold a list is an error of
type `input`.

What each call gives back is checked against `expects`, one call at a time.
This holds for an operation and for a called procedure.

When all calls have returned, each place in `writes` receives the list of what
came back, in the order of the items. An item for which the member did not
come back has `null` in the list. For an empty list nothing is asked, and the
places receive an empty list. The step then goes to its landing point.

If any call fails, the step takes the error exit. No further call is started.
Calls that are already running are not undone, and what they answer after that
is not used.

The order of the results does not depend on `concurrency`. A step with `each`
has one landing point, and it asks for one piece of work: an operation or
one procedure.

An item that may fail without stopping the others is not a matter of the
step. The called procedure handles the failure and returns it as an outcome.

## Ask for a procedure and wait: `calls`

A step can call a procedure. This is how workflows are nested.

| Key | Holds |
| --- | --- |
| `calls` | The id of the procedure the step calls, or a list of ids. The step waits |

The called procedure runs on its own [context](context.md). It receives the
authority of the caller. What the step passes becomes its `parameters`. What
comes back to the step is its `data`.

Who executes the called procedure is decided by the
[unit](unit.md#how-the-executing-unit-is-found) that executes the step.

A procedure with a step that calls another procedure depends on that
procedure. The dependencies are derived from the steps.

### Several procedures at the same time

With a list, the step asks for every procedure of the list. Each receives
what the step passes. The step waits for all of them.

`concurrency` says how many run at the same time, as it does for `each`.

What comes back is one object: the members of the `data` of every procedure,
together. Two procedures that return the same member is an error.

If any of them returns an error, the step takes the error exit, as with
`each`: no other procedure is started, and those already running are not
undone.

```yaml
prepare:
  definition: Asks for the three parts at the same time and waits for all.
  reads:  { order: /parameters/order }
  writes: { box: /data/box, label: /data/label, invoice: /data/invoice }
  redirects: [ship]
  concurrency: 0
  calls:
    - org.example.pack-box
    - org.example.print-label
    - org.example.write-invoice
```

## Ask for a procedure and do not wait: `triggers`

A step can trigger a procedure and not wait for it.

| Key | Holds |
| --- | --- |
| `triggers` | The id of the procedure the step triggers. The step does not wait |

What the step passes becomes the `parameters` of the triggered procedure.
Nothing comes back. The step has one landing point, no `expects`, no `writes`
and no `within`.

The triggered procedure belongs to the same run. It receives the authority of
the step that triggered it.

The step takes the error exit only if the asking did not work. What the
triggered procedure does later does not come back to the step. An error in it
reaches nobody. It is in the [log](log.md).

## What is left to the engine

An [operation](operation.md) is described in the specification. Its
implementation is not. Hooking an implementation on a step is the concern of
the engine that runs the procedure.

A step with an `operation` is an implementation point: the engine hooks an
implementation on the address of the step.

## Findings about a step

Each finding has a code. The codes and their levels are listed in the
[check](check.md) document.

| Finding | Code |
| --- | --- |
| A procedure has no `start`, `end` or `error` step | `MISSING_STEP` |
| A landing point or an error exit names a step that is not in the procedure | `UNKNOWN_STEP` |
| A step has no landing point | `NO_LANDING_POINT` |
| A step has more than one of `operation`, `calls` and `triggers` | `TOO_MUCH_WORK` |
| A step has several landing points, and no operation asked once to return one | `CANNOT_ROUTE` |
| A key is written where it has no meaning | `MISPLACED_KEY` |
| `each` names a place that is not in `reads` | `UNREAD_LIST` |
| A step writes outside `/data` | `WRITES_OUTSIDE_DATA` |
| A step reads a place under `/data`, and no step that can run before it writes there | `NOTHING_WRITTEN` |
| A step reads or writes a place that the schema of the context does not name | `UNNAMED_PLACE` |
| What receives the data needs a member that the step does not read | `NOT_PASSED` |
| A step writes or expects a member that cannot come back | `NOT_RETURNED` |
| No value can match both the schema where the data comes from and the one where it goes | `DOES_NOT_FIT` |
| A step passes or writes a member that the schema on the other side does not name | `UNNAMED_MEMBER` |
| A step needs a place, and on some way to it nothing writes there | `NOT_ALWAYS_WRITTEN` |
| No way leads to `end`, or a run can go round for ever | `NEVER_ENDS` |
| No way leads from `start` to the step | `UNREACHED` |
| A schema that is referred to is not there, or cannot be used as one | `UNKNOWN_SCHEMA` |
| A schema is missing where data crosses a boundary | `NO_SCHEMA` |
| A step other than `end` and `error`, or an operation, has no `definition` | `NO_DEFINITION` |

## Example

A step that routes and a step that transforms:

```yaml
check:
  definition: Decides whether to go on.
  reads: { number: /data/number }
  redirects: [decrement, end]       # what comes back is one of these
  passes: { $ref: 'schemas.yaml#/components/schemas/NumberIn' }
  operation:
    definition: Returns `decrement` when the number is above zero, and `end` when it is zero.

decrement:
  definition: Reduces the number by one.
  reads:  { number: /data/number }
  writes: { number: /data/number }
  redirects: [check]
  passes:  { $ref: 'schemas.yaml#/components/schemas/NumberIn' }
  expects: { $ref: 'schemas.yaml#/components/schemas/NumberOut' }
  operation:
    definition: Returns the number it receives, less one.
```

No step names an error exit. Each takes the `error` step of its procedure.

A step that calls a procedure once per item, two at a time:

```yaml
count:
  definition: Counts down each number of the list.
  reads:  { number: /parameters/numbers }
  each: /parameters/numbers
  concurrency: 2
  calls: org.example.count-down
  writes: { number: /data/results }
  redirects: [end]
  passes: { $ref: 'schemas.yaml#/components/schemas/NumberIn' }
```

A step that waits one day at most, and goes to its own error exit when no
answer comes:

```yaml
confirm:
  definition: Asks for a confirmation and waits for it, one day at most.
  reads:  { request: /data/request }
  writes: { confirmation: /data/confirmation }
  redirects: [send]
  error: unconfirmed
  within: P1D
  calls: org.example.confirm-request
```
