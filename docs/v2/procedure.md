# Procedure

A procedure is a workflow that a unit executes.

A procedure is an extension of a [concept](concept.md). It inherits `id`, `name`,
`definition`, `details` and `schema`.

Its `schema` defines the object it is: the procedure object.

## What it is for

A procedure is work that is asked for by name. Whoever asks knows what to give
and what comes back, and not how it is done.

Write a procedure when one of these is true:

- another unit asks for the work. A unit can ask another one for a procedure
  only, even when it has a single step;
- the work has several steps, a decision or a wait in it;
- several steps need the same work;
- the work is done for each item of a list, and one item that fails must not
  stop the others: the procedure turns the failure into an outcome.

Write an [operation](operation.md) instead when the unit does the work
itself, in one piece.

## Keys of a procedure

| Key | Holds |
| --- | --- |
| `steps` | The [steps](step.md) of the procedure, each under its key. Required |
| `context` | The [context](context.md) the procedure runs on |

A procedure has steps. A procedure without steps is not a procedure.

## A procedure from outside

A procedure receives the context and returns the context, or an error.

It receives the context entirely and returns it entirely. From outside, a
procedure is a black box. This form is the same for every procedure.

## What a procedure accepts and gives back

The schema of its context says it. The shape of `parameters` is what the
procedure accepts. The shape of `data` is what it gives back.

## The three steps every procedure has

A procedure defines its steps. Every procedure has these three:

| Step | What it is | What it holds |
| --- | --- | --- |
| `start` | Where the procedure is entered | Whatever a step holds. Only its key is reserved |
| `end` | Returns the context | No work and no landing point |
| `error` | Returns the error. A step that names no error exit takes this step | No work and no landing point |

`end` and `error` are the two ways a procedure returns. Written empty, they
take a standard definition: "Returns the context." and "Returns the error."

The error that `error` returns is the last one in `meta.errors` of the context.
When a landing point leads to `error` and no error is there, it returns one of
type `work`, with its own address as `instance`.

## What is derived from the steps

From outside, a procedure tells these things. None is written on the
procedure. All are derived from its steps.

| Derived | From |
| --- | --- |
| What it reads | The places its steps read |
| What it writes | The places its steps write |
| What it depends on | The procedures its steps call |
| What it triggers | The procedures its steps trigger |
| What its unit keeps | What the operations of its steps retrieve and store |

A place is a [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) into the
context. The `schema` of the context defines the shape of what is at a place.

## An error is when the system did not work

An error is when the system did not work.

A procedure does not declare its errors. Any procedure can return one.

An outcome of the business is not an error. It is written in the context, and
the procedure returns the context.

## How procedure, step and operation differ

A procedure is the workflow. A [step](step.md) is a slot in it. An
[operation](operation.md) is the work a step asks for.

| | Procedure | Operation |
| --- | --- | --- |
| What goes in | The context, entirely | The data a step passes, and what its unit keeps |
| What comes out | The context, entirely, or an error | The data the step expects, and what its unit is to keep, or it fails |

A loop is a step that goes to an earlier step.

Zoom into an operation and it is often a workflow. When it is, it is written
as a procedure, and the step calls it.

## How a run starts

A run starts when the root is asked for a procedure it provides. Who asks,
and when, is not written in the document. See
[where a system runs](host.md).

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
