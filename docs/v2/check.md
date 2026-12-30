# Check

A check reads a document and reports findings. It runs nothing.

The check says what is wrong or missing before anything is built. A part can
use nothing unless it is named at its boundary: a unit names the procedures
it asks for, a step names the places it reads, an operation names what it
retrieves. What nobody provides can therefore be found by reading.

## When to run it

- After each change of a document. It takes a moment, and names the place that is
  wrong.
- Before anything is built. A hole that is found now costs an answer. Found
  later, it costs a change of code.
- On the file of one unit, then on the whole system. The first says that the
  unit holds together. Only the second says that the units fit each other.
- In every automatic build. The [reference tool](#running-the-reference-tool) ends
  with 1 when a document does not pass.

[What the check does not do](#what-the-check-does-not-do) is as important: a
document that passes can still describe the wrong process.

## What a finding holds

| Key | Holds |
| --- | --- |
| `code` | What kind of finding it is. Stable: programs match on it |
| `level` | `invalid`, `error` or `report` |
| `at` | Where it is: one thing of the document. See [where a finding is](#where-a-finding-is) |
| `detail` | One finding in plain words, for a person |
| `suggest` | Optional. What would correct it. A suggestion is not part of the document until it is written |

```json
{
  "code": "CROSS_BOUNDARY",
  "level": "error",
  "at": "org.example.office",
  "detail": "Clerk asks for org.example.file-letter. Office has no wire for it, does not execute it, and does not list it in depends. Archive provides it: a wire to Archive is missing.",
  "suggest": { "wiring": { "procedure": "org.example.file-letter", "unit": "org.example.office.archive" } }
}
```

The words of `detail` are not fixed. The code, the level and the place are.

Each thing that is wrong has its own finding. A step whose landing point and
whose error exit both name a step that is not in the procedure has two
findings, with the same code and the same place.

## Where a finding is

`at` names one thing of the document.

| Thing | Written in `at` as |
| --- | --- |
| A unit or a procedure | Its id |
| A step | Its address: the id of the procedure, a dot, the key of the step |
| An operation | The address of its step, then `.operation` |
| An interaction | Its `id`. When it has none: the id of the unit, then `provides`, `depends` or `triggers`, then the id of the procedure, with a space between them |
| A wire | Its `id`. When it has none: the id of the environment, then `wires`, then the id of the procedure, with a space between them |
| A place in a malformed document | A path with `/` before each key or position: `/units/0`. `/` alone is the document. A unit in its own file has the path it would have if it were written in place |

`org.example.office.clerk depends org.example.file-letter` is an interaction.
`org.example.office wires org.example.file-letter` is a wire.

A finding is at the thing that carries what is wrong. Where a reader could
place it elsewhere:

| Finding | Is at |
| --- | --- |
| `MALFORMED` | The value that is wrong. For an unknown key or a missing key: the object that holds it or lacks it |
| `DUPLICATE_ID`, `PROCEDURE_TWICE`, `UNWRITTEN` | The id itself |
| `DUPLICATE_NAME` | The name itself |
| `CROSS_BOUNDARY` | For a step that calls or triggers: the step. For a `depends` or `triggers` of an enclosed unit: the environment that has no way to the procedure |
| `NOT_PROVIDED`, `UNUSED`, `ROOT_DEPENDS` | The interaction |
| `MISSING_STEP`, `NEVER_ENDS` | The procedure |
| `NO_SCHEMA` | The procedure, for the schema of its context. The step, for `passes` and `expects` |
| `NO_DEFINITION` | The interaction, the wire, the step or the operation that has none |
| `UNKNOWN_UNIT` | The unit whose `units` holds the reference |
| `UNKNOWN_SCHEMA` | The thing that holds the reference: a unit, an interaction, a wire, a procedure, a step, or an operation for `receives`, `returns`, `retrieves` and `stores` |
| `TWO_SHAPES` | The operation that comes second in the document |

Every other finding about a step is at the step, and every finding about a
wire is at the wire.

## The three levels of a finding

| Level | Meaning |
| --- | --- |
| `invalid` | The document breaks the format |
| `error` | The document is well formed, and something in it cannot work |
| `report` | Something to look at. The document may be right |

A document passes when it has no finding of level `invalid` or `error`.

## All findings

### The form

| Code | Level | Reported when |
| --- | --- | --- |
| `MALFORMED` | invalid | The document does not match the [schema of the form](document.md#published-schemas): an unknown key, a missing key, a wrong value |

When a document is malformed, only these findings are reported. The others
need a well formed document.

The form asks for these keys:

| Thing | Must have |
| --- | --- |
| The document | `sops`, `id`, `name`, `definition` |
| A unit that is written out | `id`, `name`, `definition` |
| A procedure that is written out | `id`, `name`, `definition`, `steps` |
| An interaction written as an object | `procedure`. Its `unit` and `relation` are not written |
| A wire | `procedure`, `unit` |
| A reference to a schema, or to the file of a unit | `$ref` |

A step and an operation have no key that must be there. A `definition` that
is missing on one of them, on an interaction or on a wire is
`NO_DEFINITION`, a report. A step without `redirects` is well formed: it is
`NO_LANDING_POINT`.

A key that these pages do not name is an unknown key. The key of a step
holds no dot and is not `context`.

### Names

| Code | Level | Reported when |
| --- | --- | --- |
| `DUPLICATE_ID` | invalid | An `id` that is written is used twice in the root |
| `DUPLICATE_NAME` | invalid | A `name` that is written is used twice in the root |
| `PROCEDURE_TWICE` | invalid | A procedure is written out more than once |
| `UNWRITTEN` | report | A procedure or a unit is named and written out nowhere in the root. A procedure the root depends on or triggers is not reported: the root says it is outside |
| `NO_DEFINITION` | report | An interaction, a wire, a step other than `end` and `error`, or an operation has no `definition` |

An `id` and a `name` count when they are written. Those taken from the
position of a thing do not. A procedure written out twice is `PROCEDURE_TWICE`
alone, and two wires for one procedure are `WIRE_TWICE` alone.

For a unit, `UNWRITTEN` is about `units`: an item there is an id alone, and
the unit is written out nowhere. A wire that names a unit which is not there
is a finding of the wire.

### Units

| Code | Level | Reported when |
| --- | --- | --- |
| `WIRE_OUTSIDE` | invalid | A wire names a unit that is neither the environment nor enclosed in it |
| `WIRE_NOT_PROVIDED` | invalid | A wire names a unit that does not provide the procedure, or the environment itself when it does not execute it |
| `WIRE_TWICE` | invalid | An environment has two wires for one procedure |
| `UNKNOWN_UNIT` | error | A reference in `units` leads to no [document](document.md#a-system-in-several-files) of this version, or back to a file that encloses it |
| `CROSS_BOUNDARY` | error | A unit asks for a procedure, and the unit that is asked has no way to it. Reported for a `depends` or `triggers` of an enclosed unit, and for a step that calls or triggers |
| `NOT_PROVIDED` | error | A unit provides a procedure, and it neither executes it nor has a wire for it |
| `ROOT_DEPENDS` | report | The root depends on a procedure. Whoever runs the system gives it |
| `UNUSED` | report | A unit lists a procedure in `depends` and none of its steps calls it, or in `triggers` and none of its steps triggers it, and no unit it encloses lists it the same way |

What is wrong with a wire is reported once, at the wire, with one code. A
wire to a unit outside the environment is `WIRE_OUTSIDE` alone. The requests
that cannot be answered because of a wrong wire are not reported as
`CROSS_BOUNDARY`.

### Steps

| Code | Level | Reported when |
| --- | --- | --- |
| `MISSING_STEP` | invalid | A procedure has no `start`, `end` or `error` step |
| `UNKNOWN_STEP` | invalid | A landing point or an error exit names a step that is not in the procedure |
| `NO_LANDING_POINT` | invalid | A step other than `end` and `error` has no landing point |
| `TOO_MUCH_WORK` | invalid | A step has more than one of `operation`, `calls` and `triggers` |
| `CANNOT_ROUTE` | invalid | A step has several landing points, and it has no operation, or it has `each` |
| `MISPLACED_KEY` | invalid | A key is written where it has no meaning. See below |
| `UNREAD_LIST` | invalid | `each` names a place that is not in `reads` |
| `WRITES_OUTSIDE_DATA` | invalid | A step writes a place that is not under `/data` |
| `NEVER_ENDS` | error | No way leads from `start` to `end`, or a run can come to a step from which no way leads to `end` or `error` |
| `UNREACHED` | report | No way leads from `start` to the step |

`MISPLACED_KEY` is reported for:

- anything but the keys of a concept on `end` or `error`;
- `expects`, or more than one place in `writes`, on a step that routes;
- `expects`, `writes` or `within` on a step that triggers;
- `within` on a step with no work;
- `concurrency` on a step that asks once;
- `each` on a step that calls several procedures.

A way follows landing points and the error exits that are written. A
procedure in which a key step, a landing point or a step that is named is
missing has a finding for that, and its ways are not looked at.

### Data

| Code | Level | Reported when |
| --- | --- | --- |
| `UNKNOWN_SCHEMA` | error | A reference names a schema that is not there, or that cannot be used as a schema |
| `UNNAMED_PLACE` | error | A step reads or writes a place that the schema of the context does not name |
| `NOTHING_WRITTEN` | error | A step that can be reached reads a place under `/data`, and no step that can run before it writes there. Or the context must have a member of `data` at `end`, and no step writes it |
| `NOT_ALWAYS_WRITTEN` | report | A step needs a place under `/data`, or the context must have it at `end`, and on some way nothing writes there |
| `NOT_PASSED` | error | What receives the data of a step needs a member that the step does not read |
| `NOT_RETURNED` | error | A step writes or expects a member that cannot come back: no step of the called procedure writes it, or the step has no work and does not read it |
| `DOES_NOT_FIT` | error | No value can match both the schema where the data comes from and the schema where it goes |
| `UNNAMED_MEMBER` | report | A step passes or writes a member that the schema on the other side does not name |
| `TWO_SHAPES` | invalid | Two operations of one unit name the same kept thing with two schemas |
| `NO_SCHEMA` | report | A procedure has no schema of its context; a step reads at least one place for its operation, and neither the step has `passes` nor the operation `receives`; a step that does not route writes what its operation returns, and neither the step has `expects` nor the operation `returns`; a step asks for a procedure outside the root, and has no `passes` for what it reads or no `expects` for what it writes |

## What the data findings mean

During a run, each schema is asked about the data that passes it. What does
not match is refused, and the step takes its error exit. The check reads the
same schemas before any run, and reports what is certain to be refused.

### Findings about places in the context

`UNNAMED_PLACE` asks the schema: is there such a place at all? A place is
named when each part of its path is listed under `properties`, followed
through `$ref`, `allOf`, `anyOf` and `oneOf`. A member is also named when
the object gives a schema in `additionalProperties`, and a position when a
list gives `items`. The finding is reported when an object lists its
`properties` and the part is not among them. It is not reported when the
schema leaves the question open: an object that lists no properties.

`NOTHING_WRITTEN` asks the steps: can anything have been put there? A step
can run before another when the other is reached from it, through landing
points and error exits.

`NOT_ALWAYS_WRITTEN` asks about each way. A step that fails writes nothing,
so its error exit is a way on which its places are not written. The check
does not know which way a run will go: this is something to look at.

At `end`, both are at the address of the step `end`:
`org.example.answer-letter.end`.

### Findings about both sides of a step

A step passes one member for each name in `reads`. These receive it: the
schema in `passes`, the `receives` of the operation, and the `parameters` in
the context of each procedure that the step calls or triggers. What they
list under `required` must be passed: `NOT_PASSED`.

What comes back has a schema in `expects`, in the `returns` of the
operation, and under `data` in the context of the called procedure. The
place it is written to has one in the context of the step.

`DOES_NOT_FIT` compares the schemas that one member must match, two at a
time. They do not fit when one of these is certain:

- they allow no common type, as an object and a string;
- each lists the values it allows, in `const` or `enum`, and no value is in
  both;
- one asks for a member of an object, and the schema where the data comes
  from lists its `properties` without it;
- a member that one of them asks for, or an item of a list, does not fit.

With `each`, the place that is named must be a list, and one item of it is
passed. Each place in `writes` receives a list. A step that routes writes
its landing point: each of its landing points must fit at the place.

Whatever a schema leaves open fits. A pattern, a length, a smallest number,
`if` and `not` are not compared. When nothing is reported, the data can still
be refused during a run.

A step that has a finding of level `invalid` is not looked at for these
findings.

## What the check does not do

It does not check that a rule is right, that a definition is true, or that a
process is the one the business wants. It checks that the description holds
together, so that what is built from it has no hole that was visible on
paper.

It does not read a sentence. That a rule names an outcome the step does not
have is for a person to see: [describe](describe.md) prints each decision with
its rule and its outcomes.

## The cases that every checking program must pass

Each finding has at least one small document that produces it, in
[`conformance/v2/cases`](../../conformance/v2/cases). What each must produce
is in [`conformance/v2/expected.json`](../../conformance/v2/expected.json):
the code, the level and the place.

These files are the authority. A program that checks documents of this
version conforms when it gives these findings for these files. The
[examples](examples.md) are part of the same set: each has its
`expected.json`.

## Running the reference tool

```sh
node tools/v2/check.mjs examples/v2/refund/sops.yaml
```

It prints each finding and ends with a count. It exits with 1 when the
document does not pass. It is an example of a checking program, not the
definition of one.
