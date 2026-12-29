# Step

Status: draft. Not locked.

A step is a slot in a [procedure](procedure.md). It calls an operation and
goes to the next step.

A procedure is built of steps. The steps carry the logic of the procedure.

A step is an extension of a [concept](concept.md). It inherits `id`, `name`,
`definition`, `details` and `schema`.

Its `schema` defines the object it is: the step object.

## Terms

| Term | Meaning |
| --- | --- |
| Operation | The work a step asks for. It receives data and returns data, or it fails. It is a [concept](operation.md) |
| Implementation | The code that does an operation. It is outside the specification |
| Landing point | A step of the same procedure where a step may go next |
| Error exit | The step where a step goes when its operation fails |

## Address

The name of a step is unique within its procedure.

The address of a step is the address of its procedure and the name of the
step, joined by a dot: `org.example.count-down.check`. The address is the `id`
of the step.

## What a step does

1. It reads from the [context](context.md).
2. It passes data to its operation.
3. The operation returns data, or it fails.
4. If the operation fails, the step takes the error exit.
5. Otherwise the step may write what came back into the context, and goes to a
   landing point.

A step is a wrapper of its operation. The operation does the work. The step
says what goes in, what must come back and where to go next.

## The contract with the procedure

| Key | Holds |
| --- | --- |
| `reads` | The places in the context the step reads |
| `writes` | The places in the context the step writes |
| `redirects` | The landing points of the step |
| `error` | The error exit of the step. Absent means the `error` step of the procedure |

`redirects` is a plain list. It says where the step may go. It does not say
when.

Every step has an error exit. Whatever a step calls may fail. A step that
names no error exit takes the `error` step of its procedure.

## The contract with the operation

| Key | Holds |
| --- | --- |
| `passes` | The data the step passes to the operation |
| `expects` | The data the step requires back |

Both are references to schemas, written like the `schema` of a
[concept](concept.md).

A step is written against these two schemas, not against an implementation.
Any implementation that satisfies them can be hooked on the step.

## Where the specification stops

An [operation](operation.md) is described in the specification. Its
implementation is not. Hooking an implementation on a step is the concern of
the engine that runs the procedure.

A step that calls a procedure names it in `calls`. A step without `calls` is
an implementation point: the engine hooks an implementation on the address of
the step.

## Transform or route

The operation of a step returns one of two things, never both.

| The step | The operation returns | The step then |
| --- | --- | --- |
| Transforms | Data | Goes to its one landing point |
| Routes | One of the landing points of the step | Goes there |

The operation called by a step that routes must return one of the values in
`redirects`. The step does not interpret what comes back. The returned value is
the landing point.

Either step may write what came back, at the places it declares in `writes`.
A step that routes can write the landing point it was sent to. The context
then says where the run went.

## The error exit

A step takes the error exit when the system did not work:

- its operation fails;
- what comes back does not match `expects`;
- what comes back to a step that routes is not one of its `redirects`.

The error states what is wrong: what came back and what was allowed.

## Each

A step may call its operation once per item of a list.

| Key | Holds |
| --- | --- |
| `each` | The place of the list the step iterates on. It is one of the places the step reads |
| `concurrency` | How many calls may run at the same time. Absent means 1. 0 means all at once |

Without `each`, the step calls its operation once.

With `each`, the step passes one item per call. When all calls have returned,
it writes the results as a list, in the order of the items, and goes to its
landing point. If any call fails, the step takes the error exit.

The order of the results does not depend on `concurrency`.

## Calls

The operation of a step can be a procedure. This is how workflows are nested.

| Key | Holds |
| --- | --- |
| `calls` | The id of the procedure the step calls. The step waits for it to return |

A procedure with a step that calls another procedure depends on that
procedure. The dependencies are derived from the steps.

A called procedure runs on its own [context](context.md). It receives the
authority of the caller, and what the step passes as its parameters.

## Check

| Finding | Reported when |
| --- | --- |
| Unknown step | A landing point or an error exit names a step that is not in the procedure |
| Missing step | A procedure has no `start`, `end` or `error` step |
| Unread list | `each` names a place the step does not read |

## Example

A step that routes and a step that transforms:

```yaml
check:
  reads: [/data/number]
  redirects: [decrement, end]       # the operation returns one of these
  passes: { $ref: 'schemas.yaml#/components/schemas/Number' }

decrement:
  reads: [/data/number]
  writes: [/data/number]
  redirects: [check]
  passes: { $ref: 'schemas.yaml#/components/schemas/Number' }
  expects: { $ref: 'schemas.yaml#/components/schemas/Number' }
```

No step names an error exit. Each takes the `error` step of its procedure.

A step that calls its operation once per item, two at a time:

```yaml
process:
  reads: [/data/items]
  each: /data/items
  concurrency: 2
  writes: [/data/results]
  redirects: [end]
  passes: { $ref: 'schemas.yaml#/components/schemas/Item' }
  expects: { $ref: 'schemas.yaml#/components/schemas/Result' }
```

## Not settled

- A step that triggers a procedure and does not wait.
- What comes back to the step from a called procedure.
- Whether a step that routes writes `expects`, since it is its `redirects`.
- Different operations at the same time, waiting for all of them.
- The `name` of a step as a concept, when it is not written.
