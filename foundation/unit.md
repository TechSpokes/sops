# Unit

A unit is a concept with an outside and an inside.

It is an extension of a [concept](concept.md) and inherits everything a concept
holds: `id`, `name`, `definition`, `details`, `schema`.

The unit is the one universal primitive. The same shape repeats at every level:
a unit can be enclosed in a unit, and can enclose units.

## The two sides

**Outside**, a unit interacts with its surroundings through procedures. That is
the only way to interact with a unit. From outside, the inside is a black box.

**Inside**, a unit is an environment. It encloses units and it is their
surroundings.

So the same unit is an actor to the units around it and an environment to the
units inside it. Which one it is depends only on which unit is looking.

## The outside

The outside is everything that crosses the edge of the unit. It is three keys.
Each is an array, and each is optional.

**`provides`** lists the procedures the unit carries out when asked.

**`depends`** lists the procedures the unit needs from its surroundings.
Another unit carries them out, and this unit needs the answer.

**`triggers`** lists the procedures the unit sets off in its surroundings.
Another unit carries them out, and this unit does not wait for the answer.

A unit may have any of the three, or none. A unit that only triggers is a
complete unit. If nothing carries out what it triggers, it is an unheard unit,
not a broken one.

A unit names procedures, never other units.

## Interaction

Each item of the three arrays is an interaction.

An interaction is a concept that joins one unit to one procedure. It inherits
everything a concept holds, and adds:

- **`unit`**: the id of the unit.
- **`relation`**: what the unit does with the procedure: `provides`, `depends`
  or `triggers`.
- **`procedure`**: the procedure. Either its id as a string, or the procedure
  written out as an object with at least `id`, `name` and `definition`.
- **`by`**: the unit that carries the procedure out. See
  [Wiring](#wiring).

The `definition` of an interaction says why this unit has this relation to this
procedure. `details` holds anything more.

The same procedure can be joined to many units. Each join is its own
interaction, with its own definition.

### Filling in

An interaction takes from its position whatever its position already says. The
author writes only what cannot be known otherwise.

Written inside a unit, under one of the three keys:

| Field | Where it comes from |
| --- | --- |
| `unit` | The unit it is written in |
| `relation` | The key it is written under |
| `id` | Built from the unit, the relation and the procedure |
| `name` | Built from the names of the unit and the procedure |

A written field is kept. Filling in only supplies what is absent.

The shortest form of an interaction is the id of its procedure as a string.

```yaml
id: org.example.coffee.cashier
name: Cashier
definition: Takes orders from customers and collects payment.
provides:
  - org.example.coffee.place-order
depends:
  - procedure: org.example.coffee.validate-payment
    definition: An order is only recorded once the payment is confirmed.
triggers:
  - org.example.coffee.prepare-beverage
```

After filling in, the second item is this interaction:

```yaml
id: org.example.coffee.cashier depends org.example.coffee.validate-payment
name: Cashier depends on Validate payment
unit: org.example.coffee.cashier
relation: depends
procedure: org.example.coffee.validate-payment
definition: An order is only recorded once the payment is confirmed.
```

The first and third items have no definition. The unit relates to the procedure
and nobody wrote down why. That is a visible gap.

## The inside

The inside is three keys. Each is an array, and each is optional.

**`procedures`** lists the procedures the unit carries out itself.

**`units`** lists the units enclosed in this unit. Each item is the id of a
unit, or the unit written out.

**`interactions`** holds the wiring of this environment. See
[Wiring](#wiring).

Together with `provides`, the first two lists say where each procedure is
carried out:

| The procedure is | Meaning |
| --- | --- |
| in `procedures` and in `provides` | The unit carries it out itself and offers it outside |
| in `procedures` only | Internal. Available to the units inside, invisible outside |
| in `provides` only | Offered outside, carried out by a unit inside |

Everything a unit carries out itself is available to the units inside it.

## Wiring

The wiring is the duty of the environment.

A unit only ever talks to its environment. It asks who carries out a procedure,
and the environment answers from its wiring. The wiring is written on the
environment, in `interactions`, as interactions with `by` filled.

```yaml
interactions:
  - unit: org.example.coffee.cashier
    relation: depends
    procedure: org.example.coffee.validate-payment
    by: org.example.coffee.terminal
    definition: Card payments go through the terminal, never the till.
```

### Who `by` can name

Inside an environment, `by` names one of two things:

- a sibling: another unit enclosed in the same environment, or
- the environment itself: the unit that encloses them.

Nothing else. A unit inside never reaches something outside its environment.

When a need has to leave, the answer is the environment. The environment then
meets that need through its own outside, where it is listed in `depends` or
`triggers`. There the same question is asked again, one level up. A boundary is
crossed one at a time, and each crossing is written on the unit whose boundary
it is.

```
Payment terminal   depends   authorize-card   by: Coffee shop
Coffee shop        depends   authorize-card   by: Shopping street
Shopping street    encloses  Bank, which provides authorize-card
```

### Complete wiring

An environment is complete when every dependency inside it has a wire. Until
then it is a valid description with known gaps. It is not executed with a gap:
nothing guesses a wire.

A trigger needs no wire. An unheard trigger is allowed.

### The check

When a unit is defined or changed, a check looks at its environment. It
suggests wires and flags problems. A suggestion becomes a wire only when it is
written.

The check suggests the nearest: a sibling that provides the procedure first,
then the environment itself.

| Finding | What the check does |
| --- | --- |
| A dependency with no wire, one candidate | Suggests the wire |
| A dependency with no wire, several candidates | Flags it and lists the candidates |
| A dependency with no wire, no candidate inside | Suggests passing it outward, and listing it in the `depends` of the environment |
| A wire to something that is neither a sibling nor the environment | Invalid |
| A wire to a unit that does not provide that procedure | Invalid |
| A need answered by the environment that it neither carries out nor lists outside | A crossing that is not written down |
| A provided procedure that nobody carries out | Flags it |
| A trigger with no wire | Notes it as unheard |

## Example

```yaml
id: org.example.coffee.shop
name: Coffee shop
definition: Sells prepared drinks to walk-in customers.
provides:
  - org.example.coffee.place-order
depends:
  - org.example.bank.authorize-card
units:
  - id: org.example.coffee.cashier
    name: Cashier
    definition: Takes orders from customers and collects payment.
    provides: [org.example.coffee.place-order]
    depends: [org.example.coffee.validate-payment]
    triggers: [org.example.coffee.prepare-beverage]
  - id: org.example.coffee.terminal
    name: Payment terminal
    definition: Checks that a card payment went through.
    provides: [org.example.coffee.validate-payment]
    depends: [org.example.bank.authorize-card]
  - id: org.example.coffee.barista
    name: Barista
    definition: Prepares the ordered drink.
    provides: [org.example.coffee.prepare-beverage]
interactions:
  - unit: org.example.coffee.shop
    relation: provides
    procedure: org.example.coffee.place-order
    by: org.example.coffee.cashier
  - unit: org.example.coffee.cashier
    relation: depends
    procedure: org.example.coffee.validate-payment
    by: org.example.coffee.terminal
  - unit: org.example.coffee.cashier
    relation: triggers
    procedure: org.example.coffee.prepare-beverage
    by: org.example.coffee.barista
  - unit: org.example.coffee.terminal
    relation: depends
    procedure: org.example.bank.authorize-card
    by: org.example.coffee.shop
```

## Not defined here

What a procedure is, beyond a concept that a unit can provide, depend on,
trigger or carry out.
