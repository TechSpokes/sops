# Glossary

Status: draft. Not locked.

One word has one meaning. These are the words of the foundation documents.

## Things

| Word | Meaning |
| --- | --- |
| Concept | A unit of meaning. The base of everything else |
| Unit | A node in the system. A concept with an outside and an inside |
| Environment | A unit that encloses other units |
| Root | The unit that is in no environment |
| Procedure | A workflow that a unit executes |
| Step | A slot in a procedure |
| Operation | The work a step asks for, described. A concept |
| Implementation | The code that does an operation. An engine hooks it on a step. It is outside the specification |
| Implementation point | A step with an operation |
| Engine | What runs procedures. It is outside the specification |
| Context | The data collected during one run of a procedure |
| Place | A JSON Pointer into a context |
| Run | One execution of the system. A trace in the log |
| Log | The record of what was executed |
| Address | Where a thing is in the system, written with dots |
| Error | The system did not work |
| Schema | What defines the object a thing is. Written as a reference |

## Every extension of a concept

| Word | Meaning |
| --- | --- |
| `schema` | Defines the object the thing is, whole. The same meaning on every extension |
| Taken from position | A key that is not written takes its value from where the thing is written. A written key is kept |

## Who defines what

| Defined by | What |
| --- | --- |
| A unit | Its procedures |
| A procedure | Its steps |
| A step | Its operation, unless the step calls or triggers a procedure |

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
| `calls` | A step | The step asks for a procedure and waits for it to return |
| `triggers` | A step | The step asks for a procedure and does not wait |
| `depends` | A unit | The unit asks its outside for a procedure and waits |
| `triggers` | A unit | The unit asks its outside for a procedure and does not wait |
| `provides` | A unit | The unit executes the procedure when its outside asks |

A procedure with a step that calls another procedure depends on that
procedure. The dependencies are derived from the steps.

## Who does the work of a step

| The step has | The work is done by | What comes back |
| --- | --- | --- |
| `operation` | An implementation | What the implementation returns, or it fails |
| `calls` | A procedure | The `data` of the procedure, or an error |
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
| Hooks | An engine hooks an implementation on a step |

## From step to step

| Word | Meaning |
| --- | --- |
| Landing point | A step of the same procedure where a step may go next |
| `redirects` | The landing points of a step |
| Transforms | A step with one landing point. Data comes back |
| Routes | A step with several landing points. One of them comes back |
| Error exit | Where a step goes when the system did not work |
| `start` | The step where a procedure is entered |
| `end` | The step that returns the context |
| `error` | The step that returns the error |

## Once per item

| Word | Meaning |
| --- | --- |
| `each` | The place of the list a step iterates on |
| `concurrency` | How many calls may run at the same time. Absent means 1. 0 means all at once |

## Words used for more than one thing

| Word | Uses | Which is which |
| --- | --- | --- |
| Error | An event; a key of a step; a step of a procedure | An error is the system not working. The `error` key of a step names its error exit. The `error` step of a procedure returns the error |
| `triggers` | On a step; on a unit | The same meaning on both: ask and do not wait |
| Does, carries out, executes | All three are used in the unit document for a unit and a procedure | One meaning. The word is "executes" |

## Not settled

- Whether a triggered procedure belongs to the same run.
