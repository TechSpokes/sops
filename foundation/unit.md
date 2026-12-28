# Unit

A unit is a concept that has an outside and an inside.

A unit is an extension of a [concept](concept.md). It inherits `id`, `name`,
`definition`, `details` and `schema`.

A unit is a node in the system. Its `id` is its address. Its `schema` defines
the object it is.

A unit is enclosed in exactly one environment.

Two units of the same kind are two units with two ids and the same schema.

## Terms

**Environment.** A unit that encloses other units.

**Outside.** The environment the unit is in.

**Inside.** The environment the unit is.

**Sibling.** Another unit enclosed in the same environment.

**Root.** The unit that is in no environment. Every `id` and every `name`
written in the root is unique in the root.

**Procedure.** What a unit can be asked to carry out. A procedure is a
concept. It is not defined further in this document.

## Keys of a unit

All keys are optional arrays.

| Key | Items | Holds |
| --- | --- | --- |
| `procedures` | procedures | Procedures the unit does |
| `provides` | interactions | Procedures the unit carries out when its outside asks |
| `depends` | interactions | Procedures the unit asks its outside to carry out, and waits for the answer |
| `triggers` | interactions | Procedures the unit asks its outside to carry out, and does not wait for the answer |
| `units` | units | Units the unit encloses |
| `wiring` | wires | Which unit executes a procedure in this environment |

An item of `units` is the id of a unit, or the unit written out.

`provides`, `depends` and `triggers` name procedures. They do not name units.

## Where a procedure is written

A procedure is written out once, in `procedures` of a unit that does it, with
at least `id`, `name` and `definition`.

Everywhere else the procedure is named by its id: in `provides`, `depends`,
`triggers`, in a wire, and in `procedures` of another unit that does the same
procedure.

A unit that does a procedure executes code. How is not defined in this
document.

## Interaction

An interaction joins one unit to one procedure.

An interaction is an extension of a concept. It inherits `id`, `name`,
`definition`, `details` and `schema`, and adds:

| Key | Holds |
| --- | --- |
| `unit` | The id of the unit |
| `relation` | `provides`, `depends` or `triggers` |
| `procedure` | The id of the procedure |

`definition` describes how this unit interacts with this procedure.
`details` explains why.

An interaction is written in `provides`, `depends` or `triggers` of its unit.
These keys are taken from its position when they are not written:

| Key | Value |
| --- | --- |
| `unit` | The id of the unit it is written in |
| `relation` | The key it is written under |
| `id` | `<unit id> <relation> <procedure id>` |
| `name` | `<unit name> provides <procedure name>`, `<unit name> depends on <procedure name>` or `<unit name> triggers <procedure name>` |

A written key is kept.

An interaction can be written as a string. The string is the id of the
procedure.

```yaml
depends:
  - org.example.procedure-a
  - procedure: org.example.procedure-b
    definition: How this unit interacts with procedure B.
    details: Why this unit interacts with procedure B.
```

## Wire

A wire maps one procedure to the one unit that executes it in an environment.

A wire is an extension of a concept. It inherits `id`, `name`, `definition`,
`details` and `schema`, and adds:

| Key | Holds |
| --- | --- |
| `procedure` | The id of the procedure |
| `unit` | The id of the unit that executes it |

A wire is written in `wiring` of the environment. `unit` is one of:

- a unit the environment encloses. That unit provides the procedure;
- the environment itself.

An environment has at most one wire for a procedure.

These keys are taken from the wire's position when they are not written:

| Key | Value |
| --- | --- |
| `id` | `<environment id> wires <procedure id>` |
| `name` | `<environment name> wires <procedure name>` |

```yaml
wiring:
  - procedure: org.example.procedure-a
    unit: org.example.root.unit-a
    definition: How procedure A is executed in this environment.
```

## Resolution

A unit does not choose who executes a procedure. It asks its environment.

When an environment is asked for procedure P, it takes the first that applies:

1. **It has a wire from P to an enclosed unit.** That unit executes P.
2. **It has P in its `procedures`.** The environment executes P.
3. **It was asked by an enclosed unit, and it declares P on its outside.** It
   asks its own environment for P. The relation must match: a `depends` passes
   through `depends`, a `triggers` passes through `triggers`.
4. **None of these.** Cross-boundary error. The environment is badly defined.

A missing wire and a wire from P to the environment itself resolve the same
way: by 2, 3 or 4.

A sibling is never implied. A sibling executes P only through a wire.

The same rule answers a request from the outside for a procedure the unit
provides. Only 1, 2 and 4 apply.

### At the root

The root has no environment to ask.

- A `triggers` of the root is unheard. This is valid.
- A `depends` of the root is unresolved in this root.

### Responsibility

A cross-boundary error belongs to the environment, not to the unit that asked.
The environment corrects it in one of two ways:

- it writes a wire for P;
- it declares P in its own `depends` or `triggers`. Its own environment then
  has the same duty.

## Check

A check reads a root and reports findings. It may suggest a wire. A suggested
wire is not a wire until it is written.

| Finding | Result |
| --- | --- |
| A `depends` or `triggers` of an enclosed unit ends in a cross-boundary error | Error. If one sibling provides the procedure, suggest the wire to it |
| A `provides` ends in a cross-boundary error | Error |
| A wire names a unit that is neither the environment nor enclosed in it | Invalid |
| A wire names an enclosed unit that does not provide the procedure | Invalid |
| Two wires in one environment for the same procedure | Invalid |
| Resolution returns to a unit it already passed | Error. Loop |
| A procedure is named and written out nowhere in the root | Report |
| A procedure is written out more than once in the root | Invalid |
| An `id` or `name` is used twice in the root | Invalid |
| An interaction or a wire without `definition` | Report |
| A `depends` of the root | Report as unresolved in this root |
