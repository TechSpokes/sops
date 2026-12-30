# Log

The log is the record of what the system executed.

The log is separate from the [context](context.md). The execution works on the
context. The log tells what the execution did.

An engine that conforms writes the log. The log is the evidence that what was
built was executed.

This document defines the form of a log entry. Where entries are written is
not defined here: a file, a database or a stream is the choice of whoever runs
the system.

The form is published as a schema,
[`schemas/log/2.0.0.schema.json`](../../schemas/log/2.0.0.schema.json).

## What it is for

The log answers what happened, after it happened: which way a run went, which
unit did what and when, and where it did not work. Read it to look into one run,
or to show that a process was followed.

A step never reads it. What a later step needs is in the context. Why a decision
was taken is in the context too, when the decision
[writes its reason](decisions.md#how-the-reason-of-a-decision-is-kept).

## What an entry holds

An entry records one execution: one step of a procedure, or one procedure that
was entered.

An entry has the shape and the names of an
[OpenTelemetry](https://opentelemetry.io/docs/specs/otel/trace/api/#span) span.
A run is a trace.

| Key | In OpenTelemetry | In a log entry |
| --- | --- | --- |
| `trace_id` | The trace | The id of the run, `meta.run` in the context |
| `span_id` | This span | This execution. For a procedure, `meta.execution` in its context |
| `parent_span_id` | The parent span | The execution this one is inside. Absent on the first execution of a run |
| `name` | The span name | The address of the step, or the id of the procedure that was entered |
| `start_time` | Start timestamp | When the execution started |
| `end_time` | End timestamp | When the execution returned. Absent while it has not |
| `status` | A `code`, one of `unset`, `ok` and `error`, and an optional `description` | `error` when the system did not work |
| `resource` | The entity that produced the span | The unit that executed |
| `attributes` | Additional information | None is required |

## How the entries form a tree

A procedure is a workflow. Its steps are executed inside it.

The entry of a step names, in `parent_span_id`, the entry of the procedure it
was executed in. The entry of a called procedure names the entry of the step
that called it. The whole run is rebuilt from the entries as a tree.

A step that is executed several times has several entries.

## The entry of a triggered procedure

A triggered procedure belongs to the run of the step that triggered it. Its
entry has the same `trace_id`, and names the entry of that step in
`parent_span_id`.

The step did not wait: its entry is closed before the entry of the triggered
procedure. A parent says who asked. It does not say who waited.

An error in a triggered procedure reaches no step. Its entry has the status
`error`. The log is the only place that tells it.

## What the status of an entry means

`error` means the system did not work. The entry describes what is wrong.

`unset` means the execution has not returned. When a step stops waiting
because its limit has passed, the entries of the work it waited for are
`unset` until that work returns, if it ever does.

An outcome of the business is not an error. The entry has status `ok`.

## Values in an entry

No attribute is required. What an entry must tell is in its keys.

The values a step passed, received or wrote may be written as attributes. It
depends on the log level of the engine. A sensitive value is not written.

## Ordering and cutting a long log

The steps of one procedure are executed one after the other. Ordering entries
that were written by different clocks is left to the engine.

A long log is cut by run, then by procedure. A run is a trace. A procedure is
a subtree of it.

## Example

```yaml
trace_id: 7f3a9c12e4b04d5aa1c3f09b6d2e8a41
span_id: 5b8e21c7a90f4d13
parent_span_id: 9f00c2d1e7a34b68
name: org.example.count-down.decrement
start_time: 2026-12-28T09:14:05.120Z
end_time: 2026-12-28T09:14:05.180Z
status: { code: ok }
resource: { unit: org.example.root.counter }
```
