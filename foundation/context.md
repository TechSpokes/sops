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

## Meta

| Key | Holds |
| --- | --- |
| `run` | The id of the run. It is generated when the run starts. It is the `trace_id` of the run in the log |
| `errors` | An array of errors |

## Error

An error is when the system did not work.

The cause does not matter. Everything else is not an error: an outcome of the
business, whatever it is, is written in `data`.

## A called procedure

A procedure called by a [step](step.md) runs on its own context.

| Key | In the context of the called procedure |
| --- | --- |
| `authority` | The authority of the caller |
| `parameters` | What the step passes |

## Three ids

| Id | Identifies | Where |
| --- | --- | --- |
| The address of the context | The context | `id` |
| The id of the run | One run | `meta.run` |
| An identifier the business uses | A business thing | `data` |

## Example

```yaml
id: org.example.root.context
name: Root context
definition: What the root collects during one run.
schema: { $ref: 'schemas.yaml#/components/schemas/RootContext' }
authority: user-1
parameters:
  number: 10
data:
  number: 7
meta:
  run: 7f3a9c12e4b04d5aa1c3f09b6d2e8a41
  errors: []
```

## Not settled

- How `data` is organized inside.
- What `data` holds at the start of a run, before any step.
- What an error holds.
- Where the context says which steps of the run are open.
- Whether the id of the run is the same in the context of a called procedure.
- Which context a called procedure runs on.
- Whether the names follow the standard: `input` for `parameters`.
