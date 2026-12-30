# The cases of version 2.0

These files are the authority for a program that checks documents of
[SOPs 2.0](../../docs/v2/README.md).

| File | Holds |
| --- | --- |
| `cases/<name>.yaml` | One small document. Its first line says what it shows |
| `cases/schemas.yaml` | The schemas the cases share |
| `expected.json` | For each case, by its name: the findings the document must produce |

A finding in `expected.json` has a `code`, a `level` and `at`, the place it
is reported at. The words of a finding are not fixed and are not listed.

A checking program conforms when, for each case, it reports these findings
and no other. The order of the findings does not count. The four systems
under [`examples/v2`](../../examples/v2) belong to the same set: each has
its own `expected.json`.

The [check](../../docs/v2/check.md) page defines each code, its level and
the place it is reported at.

The cases are written by hand, one or more for each code. `valid.yaml` is
the document the others start from: each case changes it in one way.
