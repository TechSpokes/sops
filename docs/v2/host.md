# Where a system runs

A document describes a system. It does not run it.

The place where the system runs is called the host in this document: an
engine with its implementations, its storage and its clock. The specification
does not define the host. It defines what a document needs from it.

## What stays out of the document

| Not in the document | Why |
| --- | --- |
| When a run starts, and what starts it | The same system runs every night in one place and on a button in another |
| The code of an operation | An operation is described. Its implementation is hooked on the step by the engine |
| Where kept things are stored | A file, a database: the choice of whoever runs the system |
| The value of a setting | It changes from place to place |
| Who may start a run or act as a unit | It belongs to the organization that runs the system |
| The clock | An engine reads it. The document only says how long a step waits |

## What the host does

### The host starts a run

The host starts a run. It asks the root for a procedure the root `provides`, and
gives the `authority` and the `parameters`. Nothing else starts a run.

### The host hooks an implementation on every operation

The host hooks an implementation on every operation: one for each step that has
an `operation`, by the address of the step.

### The host keeps what units keep

The host keeps each thing an operation `stores`, for the unit that executed it,
and gives it back to the operations that retrieve it.

### The host gives the settings

The host gives the settings. A thing that an operation retrieves and that no
operation stores must be there before the first run.

### The host answers what the root depends on

A `depends` of the root is unresolved in the root. The host answers it. What it
is given, and what it must answer, is said by the steps that call it, in their
`passes` and `expects`.

A `triggers` of the root is unheard, unless the host listens.

### The host watches the limits

The host watches the limits. When the `within` of a step has passed, the step
takes its error exit.

### The host decides who may act

`authority` says on whose behalf a run goes. The host decides whether that
authority may start the run, and who may answer as a unit: which person may
approve as the team lead.

### The host writes the log

The host writes the [log](log.md).

## What a document needs

All of it is derived from the document. Nothing is written twice.

| The host needs | Derived from |
| --- | --- |
| The procedures a run can start at | `provides` of the root |
| The operations to implement, each complete | Every step with an `operation` |
| Which of them may be asked again | `repeatable` |
| What to keep, for which unit, in which shape | `retrieves` and `stores` |
| What to give before the first run | What is retrieved and stored by nothing |
| What to answer, and in which shape | `depends` of the root, and `passes` and `expects` of the steps that call it |

`node tools/v2/describe.mjs <document>` prints the list:

```text
What Support needs from the place where it runs
  to start      org.example.handle-refund, executed by Refund desk
  to implement  10 operations, 3 of them repeatable
  to keep       limit for Refund desk. No operation stores it: it must be given
  to keep       orders for Order system. No operation stores it: it must be given
```

`node tools/v2/describe.mjs <document> <address of a step>` prints the
operation of that step, complete, as its implementer receives it.

## The runs an engine must reproduce

[`conformance/v2/runs`](../../conformance/v2/runs) holds fourteen runs of the
examples. Each file gives the start, what every operation answers, and what
must result: the context or the error, what the units keep, and the log. An
engine that conforms reproduces them. [How to use them](../../conformance/v2/README.md#runs)
is written beside them.

## No format for the host

This version gives no format for describing a host: no file that maps an
operation to its code, or a run to its schedule. A host is described by the
engine that is one.
