# Context

Status: draft. Not locked.

A context is a concept that carries the data a system collects during one run.

A context is an extension of a [concept](concept.md). It inherits `id`, `name`,
`definition`, `details` and `schema`.

## What a context is

The system is what runs. The context is the context of the system, not of one
business thing. Everything the system collects during a run lives in it.

## Keys of a context

| Key | Holds |
| --- | --- |
| `id` | The address of the context in the system. It ends in `context` |
| `schema` | The shape of `data` |
| `data` | The business data |
| `meta` | Data about the run. It holds the id of the run |

`id`, `name`, `definition`, `details` and `schema` are written once, by the
author. `meta` and `data` are filled during a run.

The id of the run is generated when the run starts.

## Three ids

| Id | Identifies | Where |
| --- | --- | --- |
| The address of the context | The context | `id` |
| The id of the run | One run | `meta` |
| An identifier the business uses | A business thing | `data` |

## Example

```yaml
id: org.example.root.context
name: Root context
definition: What the root collects during one run.
schema: { $ref: 'schemas.yaml#/components/schemas/RootContext' }
meta:
  run: 7f3a9c12
data: {}
```

## Not settled

- Where the authority is written: on whose behalf the system runs.
- Where the parameters given at the start are written.
- Where the record of how `data` changed is kept.
- How `data` is organized inside.
- The names of the keys inside `meta`.
