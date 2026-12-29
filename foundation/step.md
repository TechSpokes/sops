# Step

Status: draft. Not locked.

A step is a slot in a [procedure](procedure.md). It asks for work and goes to
the next step.

A procedure is built of steps. The steps carry the logic of the procedure.

The `definition` of a step says what the slot is in the procedure, and what
kind of work happens there.

A step is an extension of a [concept](concept.md). It inherits `id`, `name`,
`definition`, `details` and `schema`.

Its `schema` defines the object it is: the step object.

## Terms

| Term | Meaning |
| --- | --- |
| Operation | The work a step asks for. It receives data and returns data, or it fails. It is a [concept](operation.md) |
| Implementation | The code that does an operation. It is outside the specification |
| Landing point | A step of the same procedure where a step may go next |
| Error exit | The step where a step goes when the system did not work |

## Address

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

## The contract with the procedure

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

## The contract with the work

| Key | Holds |
| --- | --- |
| `passes` | The schema of the data the step passes |
| `expects` | The schema of the data the step requires back |

Both are references to schemas, written like the `schema` of a
[concept](concept.md).

A step is written against these two schemas, not against an implementation.
Any implementation that satisfies them can be hooked on the step.

## How data moves

The step passes an object. It has one member for each name in `reads`, holding
what is at the place. When a place holds nothing, the step passes nothing for
that name. The schema in `passes`, or the implementation, refuses it when the
name is needed.

What comes back is an object. Each member named in `writes` is written at its
place.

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
| `calls` | A procedure | Yes |
| `triggers` | A procedure | No |
| None of them | Nothing. What the step passes is what comes back | |

A step has at most one of `operation`, `calls` and `triggers`.

A step defines its [operation](operation.md), unless it calls or triggers a
procedure.

A step with none of them moves values from one place to another without code.

## Transform or route

| The step has | It | What comes back | The step then |
| --- | --- | --- | --- |
| One landing point | Transforms | Data | Goes to its landing point |
| Several landing points | Routes | One of its landing points | Goes there |

What comes back to a step that routes must be one of the values in `redirects`.
The step does not interpret it. The returned value is the landing point.

A step that routes does not write `expects`. It may name one place in `writes`.
The landing point is written there. The context then says where the run went.

## The error exit

A step takes the error exit when the system did not work:

- what it passes does not match `passes`;
- its work fails;
- what comes back does not match `expects`;
- what comes back to a step that routes is not one of its `redirects`.

The [error](context.md#error) states everything that is wrong: what came back
and what was allowed, field by field.

## Each

A step may ask for its work once per item of a list.

| Key | Holds |
| --- | --- |
| `each` | The place of the list the step iterates on. It is one of the places in `reads` |
| `concurrency` | How many calls may run at the same time. Absent means 1. 0 means all at once |

Without `each`, the step asks once.

With `each`, the member read from that place holds one item per call. Every
item is checked against `passes` before the first call, and the error lists
every item that is wrong.

When all calls have returned, each place in `writes` receives the list of what
came back, in the order of the items. The step then goes to its landing
point. If any call fails, the step takes the error exit.

The order of the results does not depend on `concurrency`. A step with `each`
has one landing point.

## Calls

A step can call a procedure. This is how workflows are nested.

| Key | Holds |
| --- | --- |
| `calls` | The id of the procedure the step calls. The step waits for it to return |

The called procedure runs on its own [context](context.md). It receives the
authority of the caller. What the step passes becomes its `parameters`. What
comes back to the step is its `data`.

A procedure with a step that calls another procedure depends on that
procedure. The dependencies are derived from the steps.

## Triggers

A step can trigger a procedure and not wait for it.

| Key | Holds |
| --- | --- |
| `triggers` | The id of the procedure the step triggers. The step does not wait |

What the step passes becomes the `parameters` of the triggered procedure.
Nothing comes back. The step has one landing point and no `expects`.

The step takes the error exit only if the asking did not work. What the
triggered procedure does later does not come back to the step.

## Where the specification stops

An [operation](operation.md) is described in the specification. Its
implementation is not. Hooking an implementation on a step is the concern of
the engine that runs the procedure.

A step with an `operation` is an implementation point: the engine hooks an
implementation on the address of the step.

## Check

| Finding | Reported when |
| --- | --- |
| Unknown step | A landing point or an error exit names a step that is not in the procedure |
| Missing step | A procedure has no `start`, `end` or `error` step |
| Unread list | `each` names a place that is not in `reads` |
| Nothing written | A step reads a place under `/data`, and no step that can run before it writes there |
| Unnamed place | A step reads a place that the schema of the context does not name |
| Too much work | A step has more than one of `operation`, `calls` and `triggers` |
| No definition | A step other than `end` and `error`, or an operation, has no `definition` |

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

## Not settled

- Different procedures at the same time, waiting for all of them. Proposed:
  `calls` may be a list, joined like `each`.
- A time limit on a step. Proposed: not now.
- Whether a triggered procedure belongs to the same run.
