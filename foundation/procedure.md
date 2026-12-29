# Procedure

Status: draft. Not locked.

A procedure is a workflow that a unit executes.

A procedure is an extension of a [concept](concept.md). It inherits `id`, `name`,
`definition`, `details` and `schema`.

Its `schema` defines the object it is: the procedure object.

## Keys of a procedure

| Key | Holds |
| --- | --- |
| `steps` | The [steps](step.md) of the procedure, each under its key. Optional |
| `context` | The [context](context.md) the procedure runs on |

## The outside

A procedure receives the context and returns the context, or an error.

It receives the context entirely and returns it entirely. From outside, a
procedure is a black box. This form is the same for every procedure.

## What a procedure accepts and gives back

The schema of its context says it. The shape of `parameters` is what the
procedure accepts. The shape of `data` is what it gives back.

## Start, end and error

A procedure with steps has these three:

| Step | What it is | What it holds |
| --- | --- | --- |
| `start` | Where the procedure is entered | Whatever a step holds. Only its key is reserved |
| `end` | Returns the context | No operation, no call and no landing point |
| `error` | Returns the error. A step that names no error exit takes this step | No operation, no call and no landing point |

`end` and `error` are the two ways a procedure returns. Written empty, they
take a standard definition: "Returns the context." and "Returns the error."

The error that `error` returns is the last one in `meta.errors` of the context.

## A procedure without steps

`steps` is optional. A procedure without `steps` is not written out: the
specification says what it is, not how it is executed.

When a unit of the system executes such a procedure, the procedure itself is
what must be implemented. It receives its `parameters` and returns its `data`.

## What a procedure tells

From outside, a procedure tells four things. None is written on the procedure.
All are derived from its steps.

| Derived | From |
| --- | --- |
| What it reads | The places its steps read |
| What it writes | The places its steps write |
| What it depends on | The procedures its steps call |
| What it triggers | The procedures its steps trigger |

A place is a [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) into the
context. The `schema` of the context defines the shape of what is at a place.

## Error

An error is when the system did not work.

A procedure does not declare its errors. Any procedure can return one.

An outcome of the business is not an error. It is written in the context, and
the procedure returns the context.

## Procedure, step and operation

A procedure is the workflow. A [step](step.md) is a slot in it. An
[operation](operation.md) is the work a step asks for.

| | Procedure | Operation |
| --- | --- | --- |
| What goes in | The context, entirely | The data a step passes |
| What comes out | The context, entirely, or an error | The data the step expects, or it fails |

A loop is a step that goes to an earlier step.

## Example

```yaml
id: org.example.count-down
name: Count down
definition: Reduces a number by one until it reaches zero.
context:
  schema: { $ref: 'schemas.yaml#/components/schemas/CountDownContext' }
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
  end: {}
  error: {}
```

What the procedure tells, derived from its steps:

```yaml
reads:
  - /parameters/number
  - /data/number
writes:
  - /data/number
```

## Not settled

- How a run is started from outside the root.
