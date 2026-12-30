# Glossary

One word has one meaning. These are the words of version 2.0.

## Words for the things of the format

| Word | Meaning |
| --- | --- |
| Concept | A unit of meaning. The base of everything else |
| Unit | A node in the system. A concept with an outside and an inside |
| Environment | A unit that encloses other units |
| Root | The unit that is in no environment |
| Document | One file that holds one unit: the root of a system, or a unit that another document refers to |
| Procedure | A workflow that a unit executes |
| Step | A slot in a procedure |
| Operation | The work a step asks for, described. A concept |
| Implementation | The code that does an operation. An engine hooks it on a step. It is outside the specification |
| Implementation point | A step with an operation |
| Engine | What runs procedures. It is outside the specification |
| Host | The place where a system runs: an engine, its implementations, its storage and its clock |
| Context | The data collected during one run of a procedure |
| Place | A JSON Pointer into a context |
| Run | One execution of the system, from the procedure it started at. A trace in the log |
| Log | The record of what was executed |
| Address | Where a thing is in the system, written with dots |
| Error | The system did not work |
| Schema | What defines the object a thing is. Written as a reference |
| Finding | One thing a check reports about a document |

## What every concept has

| Word | Meaning |
| --- | --- |
| `schema` | Defines the object the thing is, whole. The same meaning on every extension |
| Taken from position | A key that is not written takes its value from where the thing is written. A written key is kept |

## Who defines what

A unit defines its procedures. A procedure defines its steps. A step defines
its operation, unless it calls or triggers a procedure.

## Executing a procedure

| Word | Meaning |
| --- | --- |
| Executes | A unit executes a procedure that is written in its `procedures` |
| Execution | One step, or one procedure, executed during a run. An entry in the log |

## Asking for a procedure

To ask for a procedure is to request that it is executed. Who executes it is
decided by the unit rules: the unit itself, or the wiring of its environment.

| | Waits for the return | Does not wait |
| --- | --- | --- |
| A step | `calls` | `triggers` |
| A unit | `depends` | `triggers` |

| Word | Written on | Meaning |
| --- | --- | --- |
| `calls` | A step | The step asks for a procedure, or several, and waits |
| `triggers` | A step | The step asks for a procedure and does not wait |
| `depends` | A unit | The unit asks its outside for a procedure and waits |
| `triggers` | A unit | The unit asks its outside for a procedure and does not wait |
| `provides` | A unit | The unit executes the procedure when its outside asks |
| Wire | An environment | Which unit executes a procedure in that environment |

A procedure with a step that calls another procedure depends on that
procedure. The dependencies are derived from the steps.

## Who does the work of a step

| The step has | The work is done by | What comes back |
| --- | --- | --- |
| `operation` | An implementation | What the implementation returns, or it fails |
| `calls` | A procedure, or several | The `data` of the procedure, or an error |
| `triggers` | A procedure | Nothing |
| None of them | Nothing | What the step passes |

A step has at most one of `operation`, `calls` and `triggers`.

## A step and the context

| Word | Meaning |
| --- | --- |
| `reads` | The places in the context the step reads, each under a name |
| `writes` | The places in the context the step writes, each under a name |

## A step and its work

| Word | Meaning |
| --- | --- |
| `passes` | The schema of the data the step passes |
| `expects` | The schema of the data the step requires back |
| `receives` | The schema of the data an operation receives |
| `returns` | The schema of the data an operation returns |
| `within` | How long the step waits for its work |
| Hooks | An engine hooks an implementation on a step |

## What outlives a run

| Word | Meaning |
| --- | --- |
| Keeps | A unit keeps a thing from one run to the next |
| `retrieves` | What an operation takes from what its unit keeps |
| `stores` | What an operation gives its unit to keep |
| Setting | A kept thing that no operation stores. Whoever runs the system gives it |
| `repeatable` | Asking for the operation again is safe |

## From step to step

| Word | Meaning |
| --- | --- |
| Landing point | A step of the same procedure where a step may go next |
| `redirects` | The landing points of a step |
| Transforms | A step with one landing point. Data comes back |
| Routes | A step with several landing points. One of them comes back |
| Decision | A step that routes |
| Error exit | Where a step goes when the system did not work |
| `start` | The step where a procedure is entered |
| `end` | The step that returns the context |
| `error` | The step that returns the error |

## Asking several times

| Word | Meaning |
| --- | --- |
| `each` | The place of the list a step iterates on |
| `concurrency` | How many are asked for at the same time. Absent means 1. 0 means all at once |

## The context

| Word | Meaning |
| --- | --- |
| `authority` | On whose behalf the system runs |
| `parameters` | What was given when the procedure was asked |
| `data` | The current state. Business data |
| `meta` | Everything else: the run, the execution, the step, the errors |

## Words used for more than one thing

| Word | Uses | Which is which |
| --- | --- | --- |
| Error | An event; a key of a step; a step of a procedure; a level of a finding | An error is the system not working. The `error` key of a step names its error exit. The `error` step of a procedure returns the error. A finding of level `error` says that something in a document cannot work |
| `triggers` | On a step; on a unit | The same meaning on both: ask and do not wait |
| `schema` | On a concept; a file of schemas | The `schema` of a concept is a reference. What it refers to is a JSON Schema |
