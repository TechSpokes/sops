# Procedure

Status: draft. Not locked. Only the outside is defined.

A procedure is a workflow that a unit does.

A procedure is an extension of a [concept](concept.md). It inherits `id`, `name`,
`definition`, `details` and `schema`.

## The outside

A procedure receives the [context](context.md) and returns the context, or an
error.

It receives the context entirely and returns it entirely. From outside, a
procedure is a black box. This form is the same for every procedure.

## Keys of a procedure

Both keys are optional arrays.

| Key | Holds |
| --- | --- |
| `reads` | The places in the context the procedure reads |
| `writes` | The places in the context the procedure writes |

A place is a [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) into the
context.

A procedure does not repeat the shape of what is at a place. The `schema` of
the context defines it.

A procedure without these keys is the plain black box: the context goes in and
the context comes out.

## Error

An error is when the system did not work.

A procedure does not declare its errors. Any procedure can return one.

An outcome of the business is not an error. It is written in the context, and
the procedure returns the context.

## Procedure and operation

A procedure is the workflow. An operation is a step inside it.

| | Procedure | Operation |
| --- | --- | --- |
| What goes in | The context, entirely | An input |
| What comes out | The context, entirely, or an error | An output, or an error |

The operation is not defined in this document yet.

## Example

```yaml
id: org.example.count-down
name: Count down
definition: Reduces a number by one until it reaches zero.
reads:
  - /parameters/number
  - /data/number
writes:
  - /data/number
```

## Not settled

- The inside of a procedure: its operations, how one leads to the next, loops
  and forks.
- Whether a procedure writes only under `/data`.
- What the inherited `schema` means for a procedure.
