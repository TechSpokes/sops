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

## Not settled

- Where an operation is written.
- The keys an operation adds to those of a concept.
- The form of its `id`.
- What an operation may use besides the data it receives.
- Whether a procedure called by a step is an operation.
