# Procedure

Status: draft. Not locked.

A procedure is a workflow that a unit does.

A procedure is an extension of a [concept](concept.md). It inherits `id`, `name`,
`definition`, `details` and `schema`.

Its `schema` defines the object it is: the procedure object.

## The outside

A procedure receives the [context](context.md) and returns the context, or an
error.

It receives the context entirely and returns it entirely. From outside, a
procedure is a black box. This form is the same for every procedure.

## What a procedure provides

A procedure tells, from outside, what it reads and what it writes.

| Key | Holds |
| --- | --- |
| `reads` | The places in the context the procedure reads |
| `writes` | The places in the context the procedure writes |

Neither key is written on the procedure. Both are derived from the steps of
the procedure. What a step reads and what it writes is written on the
[step](step.md).

A place is a [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) into the
context. The `schema` of the context defines the shape of what is at a place.

A procedure also tells which procedures it depends on: the procedures its
steps call. This is derived from its steps as well.

## Start, end and error

A procedure is built of [steps](step.md). Every procedure has these three:

| Step | What it is |
| --- | --- |
| `start` | Where the procedure is entered |
| `end` | Returns the context |
| `error` | Returns the error. A step that names no error exit takes this step |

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

What the author writes:

```yaml
id: org.example.count-down
name: Count down
definition: Reduces a number by one until it reaches zero.
```

What the procedure provides, derived from its steps:

```yaml
reads:
  - /parameters/number
  - /data/number
writes:
  - /data/number
```

## Not settled

- What the `start`, `end` and `error` steps may hold.
- How what the steps read and write combines into what the procedure provides.
- Whether anything is written outside `/data`.
- Where the steps are written on the procedure object.
