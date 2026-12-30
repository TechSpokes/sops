# Context

A context is a concept that carries the data a system collects during one run.

A context is an extension of a [concept](concept.md). It inherits `id`, `name`,
`definition`, `details` and `schema`.

Its `schema` defines the object it is: the whole context object.

## What a context is

The system is what runs. The context is the context of the system, not of one
business thing. Everything the system collects during a run lives in it.

The context holds the current state. It does not hold its own past. What was
executed is written to the [log](log.md).

A context lives for one run. What must outlive the run is
[kept by a unit](operation.md#what-a-unit-keeps).

## What it is for

The context carries the data of a run from one step to the next. Each step names
what it reads there and what it writes there, so the document tells where every
value comes from. And because the state of the run is in it, a run can stop and
go on later.

| The data | Belongs in |
| --- | --- |
| Is given when the procedure is asked for | `parameters` |
| Is found or made on the way, or is what the procedure gives back | `data` |
| Says on whose behalf it is done | `authority` |
| Must still be there in the next run | What a [unit keeps](operation.md#what-a-unit-keeps), not the context |
| Is set by the business and differs from place to place, such as a limit | A [setting](operation.md#a-setting-is-what-nobody-stores), not the context |
| Is large, such as a photo | Its [address](#a-large-thing-is-passed-by-its-address) in the context |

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
`authority`, of `parameters` and of `data`. How `data` is organized inside is
decided by that schema, and by nothing else.

The keys every context has are published as a schema,
[`schemas/context/2.0.0.schema.json`](../../schemas/context/2.0.0.schema.json).
The schema of a context extends it, by a reference to its
[`$id`](document.md#published-schemas).

## A large thing is passed by its address

A photo, a recording or a long file is not carried in the context. The
context holds its address, and what is needed to tell it apart, such as a
digest of its content:

```yaml
photo:
  address: https://files.example.org/photos/7f3a9c12
  digest: sha256-7f3a9c12
```

An operation that receives the address may open it: the thing is part of what
it received. Its schema describes the address, and its definition says what is
found there.

## Each procedure has its own context

Each [procedure](procedure.md) runs on its own context. The context is written
in `context` of the procedure.

These keys are taken from its position when they are not written:

| Key | Value |
| --- | --- |
| `id` | The id of the procedure, a dot, `context` |
| `name` | `<procedure name> context` |

## Authority: on whose behalf a run goes

`authority` says on whose behalf the system runs: a person, a role, a
schedule.

It is given when the run starts, by whoever starts it. A called procedure and
a triggered procedure receive it unchanged.

The specification does not say what it holds, and does not interpret it. The
schema of the context fixes its shape. Who may start a run, and who may act
as a unit, is decided [where the system runs](host.md).

## Meta: the run, the step and the errors

| Key | Holds |
| --- | --- |
| `run` | The id of the run. It is generated when the run starts. It is the `trace_id` of the run in the log |
| `execution` | The id of this execution of the procedure. It is the `span_id` of its entry in the log |
| `step` | The step the procedure is at. With it, a run can stop and go on later |
| `errors` | An array of errors |

A procedure executed twice in one run has two contexts. `execution` tells
them apart.

## When a context is checked

When a procedure is entered, `data` is an empty object.

When a procedure is entered, what the caller gives is checked against the
schema of the context: `authority` and `parameters`. At `end`, the whole
context is checked. In between, `data` is being built.

## What an error holds

An error is when the system did not work.

The cause does not matter. Everything else is not an error: an outcome of the
business, whatever it is, is written in `data`.

An error is added to `meta.errors`. A step that handles errors reads it there.
An error that a step has handled stays there: the context tells what did not
work, even when the run went on.

An error has the names of
[RFC 9457](https://www.rfc-editor.org/rfc/rfc9457), problem details:

| Key | Holds |
| --- | --- |
| `type` | What kind of thing did not work. One of four words |
| `title` | What did not work, in a few words |
| `detail` | An explanation of this occurrence. Optional |
| `instance` | The address of the step where it happened. The id of the procedure, when what it was given is refused |
| `errors` | Everything that is wrong, one item for each |

| `type` | What did not work |
| --- | --- |
| `input` | What was passed or given does not match its schema |
| `work` | The work failed |
| `output` | What came back does not match what was required |
| `time` | No answer came within the limit |

An item of `errors` has a `pointer`, a JSON Pointer to the field that is
wrong, and a `detail`, what is wrong with it. The pointer starts at what was
checked:

| What was checked | The pointer starts at |
| --- | --- |
| What a procedure is given, and the context at `end` | The context: `#/parameters/number` |
| What a step passes, and what comes back | That object: `#/number` |
| What a step with `each` passes | The list of calls. The position comes first, from 0: `#/2/number` |
| What an operation gives to be kept | `stores`, then the name: `#/stores/orders/0` |

A member that is missing is named at the object that lacks it.

```yaml
type: output
title: What came back does not match expects
instance: org.example.count-down.decrement
errors:
  - { pointer: '#/number', detail: must be >= 0 }
  - { pointer: '#/note', detail: must be string }
```

## What a called procedure receives

A procedure called or triggered by a [step](step.md) runs on its own context.

| Key | In the context of that procedure |
| --- | --- |
| `authority` | The authority of the step that asked |
| `parameters` | What the step passes |
| `meta.run` | The run of the step that asked |
| `meta.execution` | A new id |

An error that a called procedure returns is added to `meta.errors` of the
caller as it is. Its `instance` still names the step where it happened.

## Four ids and what each identifies

| Id | Identifies | Where |
| --- | --- | --- |
| The address of the context | The context | `id` |
| The id of the run | One run | `meta.run` |
| The id of the execution | One execution of the procedure in the run | `meta.execution` |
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
  execution: 9f00c2d1e7a34b68
  step: check
  errors: []
```
