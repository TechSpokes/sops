# Log

Status: draft. Not locked.

The log is the record of what the system executed.

The log is separate from the [context](context.md). The execution works on the
context. The log tells what the execution did.

This document defines the form of a log entry. Where entries are written is
not defined here: a file, a database or a stream is the choice of whoever runs
the system.

## Entry

An entry records one execution: one step of a procedure, or one procedure that
was entered.

An entry has the shape and the names of an
[OpenTelemetry](https://opentelemetry.io/docs/specs/otel/trace/api/#span) span.
A run is a trace.

| Key | Holds | Ours |
| --- | --- | --- |
| `trace_id` | The trace | The id of the run, `meta.run` in the context |
| `span_id` | This span | This execution |
| `parent_span_id` | The parent span | The execution this one is inside. Absent on the first execution of a run |
| `name` | The span name | The step, or the procedure that was entered |
| `start_time` | Start timestamp | When the execution started |
| `end_time` | End timestamp | When the execution returned. Absent while it has not |
| `status` | `unset`, `ok` or `error` | `error` when the system did not work |
| `resource` | The entity that produced the span | The unit that executed |
| `attributes` | Additional information | See below |

## Nesting

A procedure is a workflow. Its steps are executed inside it.

The entry of a step names, in `parent_span_id`, the entry of the procedure it
was executed in. The whole run is rebuilt from the entries as a tree.

A step that is executed several times has several entries.

## Status

`error` means the system did not work. The entry describes what is wrong.

An outcome of the business is not an error. The entry has status `ok`, and the
outcome is in its attributes.

## Attributes

| Attribute | Holds |
| --- | --- |
| `procedure` | The id of the procedure the step belongs to |
| `authority` | On whose behalf the run executes |
| `answer` | The way out the step took |
| `change` | What the step changed in `data` of the context, as a [JSON Patch](https://www.rfc-editor.org/rfc/rfc6902) |

## Check

Start from `parameters` of the context. Apply every `change` of the run, in
order. The result equals `data` of the context.

## Example

```yaml
trace_id: 7f3a9c12e4b04d5aa1c3f09b6d2e8a41
span_id: 5b8e21c7a90f4d13
parent_span_id: 9f00c2d1e7a34b68
name: decrement
start_time: 2026-12-28T09:14:05.120Z
end_time: 2026-12-28T09:14:05.180Z
status: { code: ok }
resource: { unit: org.example.root.counter }
attributes:
  procedure: org.example.count-down
  authority: user-1
  change: [{ op: replace, path: /number, value: 9 }]
```

## Not settled

- Whether the log is required, as the proof of what was executed, or optional.
- The names of the attributes.
- How the order of entries is fixed when clocks disagree.
- How a large or sensitive value is written in `change`.
- How a long log is cut into parts that can be checked alone.
