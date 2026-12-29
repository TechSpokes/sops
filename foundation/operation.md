# Operation

Status: draft. Not locked.

An operation is the work a [step](step.md) asks for. It receives data and
returns data, or it fails.

An operation is an extension of a [concept](concept.md). It inherits `id`,
`name`, `definition`, `details` and `schema`.

Its `schema` defines the object it is: the operation object.

## What an operation is for

An operation is what is given to whoever develops its implementation: a person
or an agent. It holds the information needed to develop the proper
implementation.

## Operation and implementation

| Word | Meaning | Where |
| --- | --- | --- |
| Operation | The work, described | In the specification |
| Implementation | The code that does the work | Outside the specification. An engine hooks it on the step |

## Who defines an operation

Each thing is defined by the thing responsible for it:

| Defined by | What |
| --- | --- |
| A unit | Its procedures |
| A procedure | Its steps |
| A step | Its operation, unless the step calls or triggers a procedure |

An operation is written inside its step, under `operation`. A step has at most
one operation. An operation is written nowhere else.

Work that several steps need is a [procedure](procedure.md). A procedure is
written once and called by its id.

## Keys of an operation

| Key | Holds |
| --- | --- |
| `receives` | The schema of the data the operation receives |
| `returns` | The schema of the data the operation returns |

These keys are taken from the position of the operation when they are not
written:

| Key | Value |
| --- | --- |
| `id` | The address of its step, a dot, `operation` |
| `name` | `<step name> operation` |
| `receives` | The `passes` of its step |
| `returns` | The `expects` of its step. For a step that routes, a schema that allows only its `redirects` |

A written key is kept.

## Step and operation

| | Says | Its scope |
| --- | --- | --- |
| Step | What the slot is, and what kind of work happens there | The procedure: the context, the landing points and the error exit |
| Operation | What the implementer needs to build the work | The work alone: what it receives, what it returns and what it must do |

An operation knows nothing of the procedure it is used in. It does not see the
context. For a step that routes, it knows the landing points only as the
values it may return.

The `definition` of an operation says what the work must do. Its `details`
hold the rules and the reasons the implementer needs.

## What an operation may use

What an operation needs is in what it receives.

Work that reaches outside the unit is a procedure, and the step calls it.

## Example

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

The operation object, complete. This is what the implementer receives:

```yaml
id: org.example.count-down.decrement.operation
name: Count down decrement operation
definition: Returns the number it receives, less one.
details: The number never goes below zero. Given zero, the operation fails.
receives: { $ref: 'schemas.yaml#/components/schemas/NumberIn' }
returns:  { $ref: 'schemas.yaml#/components/schemas/NumberOut' }
```
