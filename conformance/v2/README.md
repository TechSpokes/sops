# The cases and the runs of version 2.0

These files are the authority for a program that checks documents of
[SOPs 2.0](../../docs/v2/README.md), and for an engine that runs them. They are
data: a program in any language can read them.

## Cases

| File | Holds |
| --- | --- |
| `cases/<name>.yaml` | One small document. Its first line says what it shows |
| `cases/schemas.yaml` | The schemas the cases share |
| `cases/files/` | Units in documents of their own, that some cases refer to. They are not cases |
| `expected.json` | For each case, by its name: the findings the document must produce |

A finding in `expected.json` has a `code`, a `level` and `at`, the place it
is reported at. The words of a finding are not fixed and are not listed.

A checking program conforms when, for each case, it reports these findings
and no other. The order of the findings does not count. The five systems
under [`examples/v2`](../../examples/v2) belong to the same set: each has
its own `expected.json`.

The [check](../../docs/v2/check.md) page defines each code, its level and
the place it is reported at.

The cases are written by hand, one or more for each code. `valid.yaml` is
the document the others start from: each case changes it in one way.

## Runs

Each file in `runs` is one run of one document. Its first line says what it
shows.

| Key | Holds |
| --- | --- |
| `document` | The document, relative to the file |
| `start` | The `procedure` the root is asked for, the `authority` and the `parameters` |
| `kept` | What the units keep before the run. Absent when they keep nothing |
| `answers` | For each operation, by the address of its step: what it answers |
| `outside` | The same for each procedure outside the root, by its id |
| `result` | `data` of the context at `end` with `errors`, those in `meta.errors`. Or `error`, when the run ends with one |
| `keeps` | What the units keep after the run. A unit that keeps nothing is not listed |
| `log` | The entries of the run as a tree: `name`, `unit`, `status` and the entries `inside` |

An answer has these keys:

| Key | Holds |
| --- | --- |
| `receives` | What the step must pass. An answer is given once, to a call that brings exactly this |
| `retrieves` | What the unit must give to the operation from what it keeps. Absent when it gives nothing |
| `returns` | What the operation returns. Absent when it returns nothing |
| `stores` | What the operation gives its unit to keep |
| `fails: true` | The operation fails |
| `silent: true` | The operation never answers. The limit of the step that waits for it passes after all other work has ended |

An engine reproduces a run when:

- every answer is used, and no operation is asked without an answer in the
  file. The engine does not ask a second time for work that failed;
- `result`, `keeps` and `log` are what the file says, once everything that
  was triggered has ended.

An error is compared by its `type` and its `instance`. When the file lists
`pointers`, the error names exactly these places, in any order. A member that
is missing is named at the object that lacks it. The words of an error are
not compared.

The entries inside a procedure are in the order they were executed. The
entries inside a step have no order, because a step may ask for several
things at the same time. Ids and times are not compared.

The result of a run does not depend on how fast an operation answers. The runs
do not cover what depends on the moment: two runs at the same time, and how
many calls are made at once.
