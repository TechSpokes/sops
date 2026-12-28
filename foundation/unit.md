# Unit

A unit is a concept that has an outside and an inside.

A unit is an extension of a [concept](concept.md). It inherits `id`, `name`,
`definition`, `details` and `schema`.

## Terms

**Environment.** A unit that encloses other units.

**Outside.** The environment the unit is in.

**Inside.** The environment the unit is: the units it encloses.

**Sibling.** Another unit enclosed in the same environment.

**Procedure.** What a unit can be asked to carry out. A procedure is a
concept. It is not defined further in this document.

## Keys of a unit

All keys are optional arrays.

| Key | Items | Holds |
| --- | --- | --- |
| `provides` | interactions | Procedures the unit carries out when its outside asks |
| `depends` | interactions | Procedures the unit asks its outside to carry out, and waits for the answer |
| `triggers` | interactions | Procedures the unit asks its outside to carry out, and does not wait for the answer |
| `procedures` | procedures | Procedures the unit carries out itself |
| `units` | units | Units the unit encloses |
| `interactions` | interactions | The wiring of the inside |

An item of `procedures` is the id of a procedure, or the procedure written out.
An item of `units` is the id of a unit, or the unit written out.

A unit names procedures in `provides`, `depends` and `triggers`. It does not
name units there.

A procedure listed in `procedures` is available to the units inside. It is
available to the outside only if it is also listed in `provides`.

A procedure listed in `provides` and not in `procedures` is carried out by a
unit inside.

## Interaction

An interaction joins one unit to one procedure.

An interaction is an extension of a concept. It inherits `id`, `name`,
`definition`, `details` and `schema`, and adds:

| Key | Holds |
| --- | --- |
| `unit` | The id of the unit |
| `relation` | `provides`, `depends` or `triggers` |
| `procedure` | The id of the procedure, or the procedure written out with at least `id`, `name` and `definition` |
| `by` | The id of the unit that carries the procedure out. For `triggers`, one id or a list of ids |

`definition` describes how this unit interacts with this procedure.
`details` explains why.

### Derived keys

An interaction written in `provides`, `depends` or `triggers` of a unit takes
these keys from its position when they are not written:

| Key | Value |
| --- | --- |
| `unit` | The id of the unit it is written in |
| `relation` | The key it is written under |
| `id` | `<unit id> <relation> <procedure id>` |
| `name` | `<unit name> provides <procedure name>`, `<unit name> depends on <procedure name>` or `<unit name> triggers <procedure name>` |

A written key is kept.

An interaction can be written as a string. The string is the id of the
procedure. All other keys are derived or absent.

```yaml
depends:
  - org.example.coffee.validate-payment
  - procedure: org.example.coffee.record-order
    definition: Sends the paid order to be recorded and waits for the receipt number.
    details: The order must exist in the register before a drink is made.
```

## Wiring

The wiring of an environment is the list of interactions that have `by`. It is
written in `interactions` of the environment.

A unit does not choose who carries out a procedure. It asks its environment.
The environment answers from its wiring.

The environment wires two kinds of interaction:

1. Its own `provides`.
2. The `depends` and `triggers` of the units it encloses.

In both, `by` names the environment itself or a unit it encloses. No other
value is valid.

`by` naming the environment itself means one of two things:

- The environment carries the procedure out itself. The procedure is in its
  `procedures`.
- The environment asks its own outside. The procedure is in its `depends` or
  `triggers`, and the environment it is in wires that interaction.

```yaml
interactions:
  - unit: org.example.coffee.cashier
    relation: depends
    procedure: org.example.coffee.validate-payment
    by: org.example.coffee.terminal
```

## Complete environment

An environment is complete when:

- every `provides` of the environment has a wire, or the procedure is in its
  `procedures`;
- every `depends` of every unit it encloses has a wire.

A `triggers` without a wire is valid. Nothing carries the procedure out.

An environment that is not complete is a valid description. It is not executed.

## Check

A check reads an environment and reports findings. It may suggest a wire. A
suggested wire is not a wire until it is written.

To suggest `by`, the check takes the first that exists:

1. A sibling that provides the procedure.
2. The environment, if it carries the procedure out itself.
3. The environment, if it lists the procedure in `depends` or `triggers`.

| Finding | Result |
| --- | --- |
| A `depends` without a wire, one candidate | Suggest the wire |
| A `depends` without a wire, several siblings provide the procedure | Report the candidates |
| A `depends` without a wire, no candidate | Report. Suggest listing the procedure in `depends` of the environment |
| `by` names a unit that is neither the environment nor enclosed in it | Invalid |
| `by` names a unit that does not provide the procedure | Invalid |
| `by` names the environment, and the procedure is not in its `procedures`, `depends` or `triggers` | Invalid |
| A `provides` that the unit does not carry out and no enclosed unit provides | Report |
| A `triggers` without a wire | Report as not carried out |
| An interaction without `definition` | Report |
