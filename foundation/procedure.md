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

## What a procedure provides

A procedure tells, from outside, what it reads and what it writes.

| Key | Holds |
| --- | --- |
| `reads` | The places in the context the procedure reads |
| `writes` | The places in the context the procedure writes |

Neither key is written on the procedure. Both are derived from the operations
of the procedure. What an operation reads and what it writes is written on the
operation.

A place is a [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) into the
context. The `schema` of the context defines the shape of what is at a place.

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
| What it reads and writes | Derived from its operations | Written on it |

The operation is not defined in this document yet.

## Example

What the author writes:

```yaml
id: org.example.count-down
name: Count down
definition: Reduces a number by one until it reaches zero.
```

What the procedure provides, derived from its operations:

```yaml
reads:
  - /parameters/number
  - /data/number
writes:
  - /data/number
```

## Not settled

- The inside of a procedure: its operations, how one leads to the next, loops
  and forks.
- How what the operations read and write combines into what the procedure
  provides.
- Whether anything is written outside `/data`.
- What the inherited `schema` means for a procedure.
