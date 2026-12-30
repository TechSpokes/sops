# Pictures

A document can be drawn. A picture is derived from the document, or from the
[log](log.md) of a run, and it adds nothing to them. Nothing reads a picture
back.

Pictures are not part of the format. This page says what the reference tools
draw, from what, and in which formats they write it.

## Four pictures and what each answers

| Picture | Answers | Drawn from |
| --- | --- | --- |
| The system | Who is there, who asks whom for what, what each unit keeps | The units, the wires, and the `calls` and `triggers` of the steps |
| A procedure | What happens, in what order, and what happens when a step fails | The steps of one procedure |
| A decision | On what it is taken, where each of those comes from, where it can lead | One step that routes, and the steps before it |
| A run | Who asked whom, in the order it happened, and the way each decision went | The log of one run |

The first three show what can happen. The fourth shows what did happen.

There is no picture of all the data of a procedure. Drawn with every place
and every step, it cannot be read. The picture of a decision answers the same
question for one step at a time.

## The picture of the system

This is the office of the [small document](README.md#a-small-document-and-what-the-check-finds-in-it), with
an archive that files the letters.

```mermaid
flowchart LR
  n1(["Host"])
  subgraph n2["Office"]
    n3["Clerk"]
    n4["Archive"]
  end
  n1 ==>|"Answer letter"| n3
  n3 -->|"File letter"| n4
  classDef outside fill:#eef2f7,stroke:#64748b,color:#1c1c1c,stroke-dasharray:4 3
  class n1 outside
```

A unit is a box. A unit that encloses others is a frame around them.

An arrow comes from a step. The unit that executes the step is at its start.
The unit that executes the procedure the step asks for is at its end, found
the way the [unit page](unit.md#how-the-executing-unit-is-found) says. The arrow carries the name
of the procedure.

| Drawn | Means |
| --- | --- |
| Thick arrow from the host | The [host](host.md) can start this procedure: the root provides it |
| Solid arrow | A step calls the procedure and waits |
| Dotted arrow | A step triggers the procedure and does not wait |
| Arrow to the host | The root asks its own outside for the procedure |
| Cylinder | What a unit keeps from one run to the next |
| Yellow cylinder | Kept, and no operation stores it: it must be given before the first run |
| Red box | A procedure that nobody executes, or a thing the check has a finding at |

### How a missing unit is drawn

Take the archive out of the office. The clerk still asks for a letter to be
filed.

```mermaid
flowchart LR
  n1(["Host"])
  subgraph n2["Office - CROSS_BOUNDARY"]
    n3["Clerk"]
  end
  n4(["Nobody: org.example.file-letter - UNWRITTEN"])
  n1 ==>|"Answer letter"| n3
  n3 -->|"org.example.file-letter"| n4
  classDef missing fill:#fde8e8,stroke:#c0392b,color:#7b1d1d
  class n2,n4 missing
  classDef outside fill:#eef2f7,stroke:#64748b,color:#1c1c1c,stroke-dasharray:4 3
  class n1 outside
```

The arrow ends at a red box: nobody executes the procedure. The
[check](check.md) has two findings, and each is written on the thing it is
at: `CROSS_BOUNDARY` on the office, `UNWRITTEN` on the procedure.

A finding is put on a picture when it is at a unit, a procedure or a step
that the picture shows. The other findings are listed under the picture.

## The picture of a procedure

```mermaid
flowchart TB
  n1["start"]
  n2[["file: File letter (Archive)"]]
  n3(("end"))
  n1 --> n2
  n2 --> n3
```

Each step is drawn by what it does. A step is written with its `name`, or
with its key when it has no name.

| Step | Drawn as | Written on it |
| --- | --- | --- |
| Asks for an operation | Box | |
| Calls one procedure or several | Box with double sides | The procedures, and who executes each |
| Triggers a procedure | Flag | The procedure, who executes it, and `no wait` |
| Moves values, with no work | Rounded box | |
| Has more than one landing point | Diamond | Each way out carries the name of the step it leads to |
| `end` | Circle | |
| `error` | Red circle | |

A step with `within` says how long it waits at most, in words: `P3D` is
written `3 days`. A step with `each` says the place of its list and how many
it asks for at the same time.

A dotted arrow is the way a step takes when it fails, or when no answer comes
within its limit. It leads to the step named in `error`. A step with a limit
and no `error` leads to the `error` step of the procedure.

The `error` step is drawn when such an arrow leads to it. A step that fails
and has neither `error` nor `within` has no arrow: it ends the procedure with
an error, as every step can.

## The picture of a decision

A [decision](decisions.md) is drawn from left to right:

- where each value comes from: the step that writes its place, or what was
  given when the procedure was asked for;
- the places the decision reads, and what its operation retrieves from what
  its unit keeps;
- the decision, with who takes it;
- the steps it can lead to.

A place that no step writes before the decision is drawn in red, with
`Nothing writes it`.

## The picture of a run

A run is drawn as a sequence, from the top down. Each unit that took part is
a column. An arrow is one procedure that was asked for, with a closed head
when the asking step waited and an open head when it did not. A note on a
column tells the way a decision went: the step, and the step it went to.

A procedure that ended with an error is marked `(error)`.

The picture is read from the [log](log.md) alone, with the document for the
names. It needs no clock: the order is the order of the entries.

## A picture as data

Each picture is first a plain description, in JSON. The other formats are
written from it. This is the system above:

```json
{
  "view": "system",
  "of": "org.example.office",
  "title": "Office",
  "nodes": [
    { "id": "outside", "kind": "outside", "label": "Host" },
    { "id": "org.example.office", "kind": "environment", "label": "Office", "at": "org.example.office" },
    { "id": "org.example.office.clerk", "kind": "unit", "label": "Clerk", "at": "org.example.office.clerk", "inside": "org.example.office" },
    { "id": "org.example.office.archive", "kind": "unit", "label": "Archive", "at": "org.example.office.archive", "inside": "org.example.office" }
  ],
  "edges": [
    { "from": "outside", "to": "org.example.office.clerk", "kind": "starts", "label": "Answer letter", "at": "org.example.answer-letter" },
    { "from": "org.example.office.clerk", "to": "org.example.office.archive", "kind": "asks", "label": "File letter", "at": "org.example.file-letter" }
  ]
}
```

| Key | Holds |
| --- | --- |
| `view` | `system`, `procedure`, `decision` or `run` |
| `of` | What is drawn: the id of the root, the id of the procedure, the address of the step, or the id of the run |
| `nodes` | The things drawn. Each has an `id`, a `kind` and a `label` |
| `edges` | The arrows. Each has `from`, `to` and a `kind`, and may have a `label` |
| `at` | On a node or an edge: the id or the address of the thing in the document it stands for |
| `inside` | On a node: the node that encloses it |
| `findings` | On a node: the codes of the findings of the check that are at it |

The edges of a run are in the order it happened.

## The formats a picture is written in

### Mermaid

[Mermaid](https://mermaid.js.org) is text that many tools draw. GitHub draws
it in a Markdown page. [draw.io](https://www.drawio.com/blog/mermaid-diagrams)
and [Excalidraw](https://github.com/excalidraw/mermaid-to-excalidraw) turn it
into shapes that can be moved and edited.

Every picture is written as Mermaid: a flowchart for the system, a procedure
and a decision, and a sequence diagram for a run.

Only generated identifiers reach the syntax of Mermaid: the nodes are `n1`,
`n2` and so on, in the order of the description. A character of a name that
Mermaid could read as syntax is written as its code point, so that it stays
visible: `"` becomes `U+22`. The same description gives the same text.

### BPMN

[BPMN 2.0](https://www.omg.org/spec/BPMN/2.0.2/) is the file format of
process modelling tools. One procedure is written as one BPMN process, with a
position for every shape.

| Step | BPMN |
| --- | --- |
| Asks for an operation | Task |
| Asks for an operation and has more than one landing point | Business rule task, then an exclusive gateway with one named flow for each landing point |
| Calls one procedure | Call activity. `calledElement` is the id of the procedure |
| Calls several procedures | One collapsed sub-process. The procedures are named in its documentation |
| Triggers a procedure | Send task |
| `each` | Multi-instance marker: sequential when `concurrency` is 1 or absent, parallel otherwise |
| `error` on a step | Error event on the border of the activity, with a flow to the named step |
| `within` | Timer event on the border of the activity. Its duration is the value of `within`, as it is written |
| `end` | End event |
| `error`, when a limit leads to it | Error end event |

BPMN has no place for some of what a step says. It is kept as words, in the
documentation of the element:

- the `definition` of the step;
- the places the step `reads` and `writes`;
- a `concurrency` above 1. BPMN says one after the other, or all at once.

The shapes that `passes` and `expects` name are not in the file. Units are
written into the names: a BPMN file holds one procedure, and who executes
what it calls is in the name of each activity.

A BPMN file is a way out of the format. It is not a second source: a change
made in a modelling tool is not read back.

## Tools

They need Node.js 24 and no network.

| Tool | Does |
| --- | --- |
| `node tools/v2/views.mjs <document>` | Prints one Markdown page with the system, each procedure and each decision |
| `node tools/v2/views.mjs <document> --json` | Prints the descriptions |
| `node tools/v2/bpmn.mjs <document> <procedure id>` | Prints one procedure as BPMN |
| `node tools/v2/render-views.mjs` | Writes the pictures beside each [example](examples.md). With `--check`, fails when one is stale |

The page of a document links each procedure and each decision to its line in
the document.

Each example has its page, with one run: for instance the
[refund example](../../examples/v2/refund/views.md).
