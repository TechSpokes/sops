# Unit

A unit is a concept that has an outside and an inside.

A unit is an extension of a [concept](concept.md). It inherits `id`, `name`,
`definition`, `details` and `schema`.

A unit is a node in the system. Its `id` is its address. Its `schema` defines
the object it is.

Every unit but the root is enclosed in exactly one environment.

Two units of the same kind are two units with two ids and the same schema.

## What it is for

A unit says who does a part of the work, and what may be asked of them. Its
outside is what the others must know. Its inside is nobody else's concern.
That is why a unit can be given to one person, team or agent to build, while
others build the rest.

Write a unit for whoever or whatever acts: a person, a team, a device, a
program, an AI model, an outside service.

Enclose units in a unit when they answer together as one: a shop, a
department, a product. The others then ask the shop, and do not know who in it
does the work.

Do not write a unit for a thing that only holds data. Name the data on the
[operation](operation.md#what-a-unit-keeps) that keeps it. And do not write one
for a piece of work: that is a [procedure](procedure.md) or an
[operation](operation.md).

| To say | Write |
| --- | --- |
| Others may ask this unit for something | `provides` |
| This unit needs something from others, and cannot go on without it | `depends` |
| This unit tells others to do something, and goes on | `triggers` |
| Who in here does what is asked | `wiring` |

## Words used on this page

### Environment

A unit that encloses other units.

### Outside

The environment the unit is in.

### Inside

The environment the unit is.

### Sibling

Another unit enclosed in the same environment.

### Root

The unit that is in no environment. Every `id` and every `name`
written in the root is unique in the root.

### Procedure

What a unit can be asked to execute. A procedure is a concept.
It is defined in the [procedure](procedure.md) document.

## Keys of a unit

All keys are optional arrays.

| Key | Items | Holds |
| --- | --- | --- |
| `procedures` | procedures | Procedures the unit executes |
| `provides` | interactions | Procedures the unit executes when its outside asks |
| `depends` | interactions | Procedures the unit asks its outside for, and waits for the answer |
| `triggers` | interactions | Procedures the unit asks its outside for, and does not wait for the answer |
| `units` | units | Units the unit encloses |
| `wiring` | wires | Which unit executes a procedure in this environment |

An item of `units` is one of three:

- the unit, written out;
- a reference to the [document of its own](document.md#a-system-in-several-files) that
  holds the unit: `{ $ref: 'clerk.yaml' }`;
- the id of a unit, as a string.

An id alone names a unit that is not written yet: the
[check](check.md) reports it as `UNWRITTEN` until the unit is written out in
its place, or in a file it refers to.

`provides`, `depends` and `triggers` name procedures. They do not name units.

## Where a procedure is written

A procedure is written out once, in `procedures` of a unit that executes it,
with `id`, `name`, `definition` and `steps`.

Everywhere else the procedure is named by its id: in `provides`, `depends`,
`triggers`, in a wire, in a step that calls or triggers it, and in
`procedures` of another unit that executes the same procedure. There it is
an item that is the id as a string.

How a unit executes a procedure is defined in the
[procedure](procedure.md) document.

## Interaction: what a unit gives or asks for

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
Its `unit` and its `relation` are its position: the unit it is written in,
and the key it is written under. They are not written a second time.

These keys are taken from its position when they are not written:

| Key | Value |
| --- | --- |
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

## Wire: who executes a procedure here

A wire maps one procedure to the one unit that executes it in an environment.

A wire is an extension of a concept. It inherits `id`, `name`, `definition`,
`details` and `schema`, and adds:

| Key | Holds |
| --- | --- |
| `procedure` | The id of the procedure |
| `unit` | The id of the unit that executes it |

A wire is written in `wiring` of the environment. `unit` is one of:

- a unit the environment encloses. That unit provides the procedure;
- the environment itself. The environment executes the procedure.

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

## How the executing unit is found

Nothing chooses who executes a procedure. A [step](step.md) that calls or
triggers a procedure asks the unit that executes the step. A unit asks its
environment.

When a unit is asked for procedure P, it takes the first that applies:

1. It has a wire from P to an enclosed unit. That unit executes P.
2. It has P in its `procedures`. The unit executes P.
3. It was asked from inside, and it declares P on its outside. It asks
   its own environment for P. The relation must match: a call passes through
   `depends`, a trigger passes through `triggers`.
4. None of these. Cross-boundary error. The unit is badly defined.

Asked from inside means asked by one of its own steps, or by a unit it
encloses.

A missing wire and a wire from P to the unit itself resolve the same way: by
2, 3 or 4.

A sibling is never implied. A sibling executes P only through a wire.

The same rule answers a request from the outside for a procedure the unit
provides. Only 1, 2 and 4 apply.

Resolution goes down through wires and up through declarations. It never
returns to a unit it passed.

### What the root cannot resolve

The root has no environment to ask.

- A `triggers` of the root is unheard in this root. This is valid.
- A `depends` of the root is unresolved in this root. Whoever runs the system
  gives it. See [where a system runs](host.md).

### Who corrects a missing way

A cross-boundary error belongs to the unit that could not answer, not to the
one that asked. It is corrected in one of two ways:

- the unit writes a wire for P;
- the unit declares P in its own `depends` or `triggers`. Its own environment
  then has the same duty.

## What a unit keeps

A unit can keep things from one run to the next. What it keeps is not written
on the unit. It is named by the [operations](operation.md#what-a-unit-keeps)
of the procedures it executes, and it is derived from them.

## Findings about a unit

A check reads a root and reports findings. It may suggest a wire. A suggested
wire is not a wire until it is written.

Each finding has a code. The codes and their levels are listed in the
[check](check.md) document.

| Finding | Code |
| --- | --- |
| A `depends` or `triggers` of an enclosed unit ends in a cross-boundary error. If one sibling provides the procedure, the wire to it is suggested | `CROSS_BOUNDARY` |
| A step calls or triggers a procedure, and its unit has no way to it | `CROSS_BOUNDARY` |
| A `provides` ends in a cross-boundary error | `NOT_PROVIDED` |
| A wire names a unit that is neither the environment nor enclosed in it | `WIRE_OUTSIDE` |
| A wire names a unit that does not provide the procedure | `WIRE_NOT_PROVIDED` |
| Two wires in one environment for the same procedure | `WIRE_TWICE` |
| A procedure or a unit is named and written out nowhere in the root | `UNWRITTEN` |
| A reference in `units` leads to no document, or back to a file that encloses it | `UNKNOWN_UNIT` |
| A procedure is written out more than once in the root | `PROCEDURE_TWICE` |
| An `id` or a `name` is used twice in the root | `DUPLICATE_ID`, `DUPLICATE_NAME` |
| An interaction or a wire without `definition` | `NO_DEFINITION` |
| A `depends` of the root | `ROOT_DEPENDS` |
| A `depends` that no step of the unit calls, or a `triggers` that no step of the unit triggers, and that no enclosed unit lists the same way | `UNUSED` |
