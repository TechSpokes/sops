# Context

Status: draft. Not locked.

A context is a concept that carries the data a system collects during one run.

A context is an extension of a [concept](concept.md). It inherits `id`, `name`,
`definition`, `details` and `schema`.

Its `schema` defines the object it is: the whole context object.

## What a context is

The system is what runs. The context is the context of the system, not of one
business thing. Everything the system collects during a run lives in it.

The context holds the current state. It does not hold its own past. What was
executed is written to the [log](log.md).

## Keys of a context

| Key | Holds | Belongs to |
| --- | --- | --- |
| `id` | The address of the context in the system. It ends in `context` | The author |
| `schema` | The shape of the whole context object | The author |
| `authority` | On whose behalf the system runs | The system |
| `parameters` | What was given at the start of the run | The business |
| `data` | The current state. Business data | The business |
| `meta` | Everything else | The system |

`id`, `name`, `definition`, `details` and `schema` are written once, by the
author. The other keys are filled during a run.

The specification gives the keys. The schema of a context fixes the shape of
`parameters` and of `data`. How `data` is organized inside is decided by that
schema, and by nothing else.

## One context for each procedure

Each [procedure](procedure.md) runs on its own context. The context is written
in `context` of the procedure.

These keys are taken from its position when they are not written:

| Key | Value |
| --- | --- |
| `id` | The id of the procedure, a dot, `context` |
| `name` | `<procedure name> context` |

## Meta

| Key | Holds |
| --- | --- |
| `run` | The id of the run. It is generated when the run starts. It is the `trace_id` of the run in the log |
| `step` | The step the procedure is at. With it, a run can stop and go on later |
| `errors` | An array of errors |

## At the start and at the end

When a procedure is entered, `data` is an empty object.

When a procedure is entered, what the caller gives is checked against the
schema of the context: `authority` and `parameters`. At `end`, the whole
context is checked. In between, `data` is being built.

## Error

An error is when the system did not work.

The cause does not matter. Everything else is not an error: an outcome of the
business, whatever it is, is written in `data`.

An error is added to `meta.errors`. A step that handles errors reads it there.

An error has the names of
[RFC 9457](https://www.rfc-editor.org/rfc/rfc9457), problem details:

| Key | Holds |
| --- | --- |
| `title` | What did not work, in a few words |
| `detail` | An explanation of this occurrence. Optional |
| `instance` | The address of the step where it happened |
| `errors` | Everything that is wrong, one item for each |

An item of `errors` has a `pointer`, a JSON Pointer to the field that is
wrong, and a `detail`, what is wrong with it.

```yaml
title: What came back does not match expects
instance: org.example.count-down.decrement
errors:
  - { pointer: '#/number', detail: must be >= 0 }
  - { pointer: '#/note', detail: must be string }
```

## A called procedure

A procedure called by a [step](step.md) runs on its own context.

| Key | In the context of the called procedure |
| --- | --- |
| `authority` | The authority of the caller |
| `parameters` | What the step passes |
| `meta.run` | The run of the caller |

## Three ids

| Id | Identifies | Where |
| --- | --- | --- |
| The address of the context | The context | `id` |
| The id of the run | One run | `meta.run` |
| An identifier the business uses | A business thing | `data` |

## Example

```yaml
id: org.example.count-down.context
name: Count down context
definition: What the count-down collects during one run.
schema: { $ref: 'schemas.yaml#/components/schemas/CountDownContext' }
authority: user-1
parameters:
  number: 10
data:
  number: 7
meta:
  run: 7f3a9c12e4b04d5aa1c3f09b6d2e8a41
  step: check
  errors: []
```

## Not settled

- What `authority` holds.
- How two contexts of the same procedure are told apart inside one run.
- Whether an error that a step has handled stays in `meta.errors`.
