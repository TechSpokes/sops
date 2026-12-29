# Check

A check reads a document and reports findings. It runs nothing.

The check says what is wrong or missing before anything is built. A part can
use nothing unless it is named at its boundary: a unit names the procedures
it asks for, a step names the places it reads, an operation names what it
retrieves. What nobody provides can therefore be found by reading.

## Finding

| Key | Holds |
| --- | --- |
| `code` | What kind of finding it is. Stable: programs match on it |
| `level` | `invalid`, `error` or `report` |
| `at` | Where it is: the address of a step, the id of a unit or a procedure, an interaction, a wire, or a path into the document |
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

## Levels

| Level | Meaning |
| --- | --- |
| `invalid` | The document breaks the format |
| `error` | The document is well formed, and something in it cannot work |
| `report` | Something to look at. The document may be right |

A document passes when it has no finding of level `invalid` or `error`.

## Findings

### The form

| Code | Level | Reported when |
| --- | --- | --- |
| `MALFORMED` | invalid | The document does not match the [schema of the form](document.md#published-schemas): an unknown key, a missing key, a wrong value |

When a document is malformed, only these findings are reported. The others
need a well formed document.

### Names

| Code | Level | Reported when |
| --- | --- | --- |
| `DUPLICATE_ID` | invalid | An `id` is used twice in the root |
| `DUPLICATE_NAME` | invalid | A `name` is used twice in the root |
| `PROCEDURE_TWICE` | invalid | A procedure is written out more than once |
| `UNWRITTEN` | report | A procedure or a unit is named and written out nowhere in the root. A procedure the root depends on or triggers is not reported: it is outside by the word of the root |
| `NO_DEFINITION` | report | An interaction, a wire, a step other than `end` and `error`, or an operation has no `definition` |

### Units

| Code | Level | Reported when |
| --- | --- | --- |
| `WIRE_OUTSIDE` | invalid | A wire names a unit that is neither the environment nor enclosed in it |
| `WIRE_NOT_PROVIDED` | invalid | A wire names a unit that does not provide the procedure, or the environment itself when it does not execute it |
| `WIRE_TWICE` | invalid | An environment has two wires for one procedure |
| `CROSS_BOUNDARY` | error | A unit asks for a procedure, and the unit that is asked has no way to it. Reported for a `depends` or `triggers` of an enclosed unit, and for a step that calls or triggers |
| `NOT_PROVIDED` | error | A unit provides a procedure, and it neither executes it nor has a wire for it |
| `ROOT_DEPENDS` | report | The root depends on a procedure. Whoever runs the system gives it |
| `UNUSED` | report | A unit lists a procedure in `depends` or `triggers`, and no step of the unit and no enclosed unit asks for it |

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

`MISPLACED_KEY` is reported for:

- anything but the keys of a concept on `end` or `error`;
- `expects`, or more than one place in `writes`, on a step that routes;
- `expects`, `writes` or `within` on a step that triggers;
- `within` on a step with no work;
- `concurrency` on a step that asks once;
- `each` on a step that calls several procedures.

### Data

| Code | Level | Reported when |
| --- | --- | --- |
| `UNKNOWN_SCHEMA` | error | A reference names a schema that is not there |
| `UNNAMED_PLACE` | error | A step reads or writes a place that the schema of the context does not name |
| `NOTHING_WRITTEN` | error | A step reads a place under `/data`, and no step that can run before it writes there |
| `TWO_SHAPES` | invalid | Two operations of one unit name the same kept thing with two schemas |
| `NO_SCHEMA` | report | A procedure has no schema of its context; a step passes data to an operation and has no `passes`; a step writes what its operation returns and has no `expects` |

## What the two data findings mean

A step that reads a place where nothing was put passes nothing to its work.
During a run, the schema in `passes` or the implementation refuses it, and
the step takes its error exit. The check finds the same before any run.

`UNNAMED_PLACE` asks the schema: is there such a place at all? It is not
reported when the schema leaves the question open, for an object that allows
any member.

`NOTHING_WRITTEN` asks the steps: can anything have been put there? A step
can run before another when the other is reached from it, through landing
points and error exits. The check does not know which way a run will go. A
place that is written on one way only is not reported.

## What the check does not do

It does not check that a rule is right, that a definition is true, or that a
process is the one the business wants. It checks that the description holds
together, so that what is built from it has no hole that was visible on
paper.

## The cases

Each finding has at least one small document that produces it, in
[`conformance/v2/cases`](../../conformance/v2/cases). What each must produce
is in [`conformance/v2/expected.json`](../../conformance/v2/expected.json):
the code, the level and the place.

These files are the authority. A program that checks documents of this
version conforms when it gives these findings for these files. The four
[examples](examples.md) are part of the same set: each has its
`expected.json`.

## The reference tool

```sh
node tools/v2/check.mjs examples/v2/refund/sops.yaml
```

It prints each finding and ends with a count. It exits with 1 when the
document does not pass. It is an example of a checking program, not the
definition of one.
