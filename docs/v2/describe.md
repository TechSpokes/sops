# Describe a business

This page goes from a business told in plain words to a document that passes
the [check](check.md). It adds no rule to the format.

The business is a small workshop. Its finished document is
[`examples/v2/repair/sops.yaml`](../../examples/v2/repair/sops.yaml). The
first draft, with its holes, is
[`first-draft.yaml`](../../examples/v2/repair/first-draft.yaml) in the same
folder.

## 1. Let the owner tell it

> A customer brings a bicycle to the desk. The mechanic says what the repair
> costs. If it is not too expensive we just do it. Otherwise we call the
> customer first. Then the mechanic repairs it, and we tell the customer.

Do not correct this text and do not complete it. What is missing in it shows
later, as findings.

## 2. Name the units

A unit is whoever or whatever does a part of the work: a person, a team, a
machine, a program, a model. Take the nouns that act.

| In the text | Unit |
| --- | --- |
| "we", "the desk" | Desk |
| "the mechanic" | Mechanic |
| "a customer" | Not decided yet: inside the workshop, or outside? |

The whole is a unit too: the workshop. It is the root.

## 3. Name what can be asked

A procedure is something one asks for and that takes more than a moment. Take
the verbs, and ask for each: who asks, who does it, does the one who asks
wait?

| In the text | Procedure | Asked by | Waits |
| --- | --- | --- | --- |
| "brings a bicycle" | Repair bicycle | The customer | |
| "says what the repair costs" | Estimate repair | Desk | Yes |
| "call the customer first" | Accept price | Desk | Yes |
| "the mechanic repairs it" | Do repair | Desk | Yes |
| "we tell the customer" | Tell customer | Desk | No |

Who waits writes `depends`. Who does not wait writes `triggers`.

## 4. Write the steps of the first procedure

Start with the procedure that begins it all, and leave the others for later.
One sentence of the owner is one step or two. An "if" is a step that routes.

```yaml
sort:
  definition: Decides whether the customer must be asked.
  reads: { price: /data/price }
  redirects: [ repair, ask ]
  operation:
    definition: Returns `repair` when the price is at most the limit, and `ask` when it is above.
```

Do not write schemas yet. The first draft is about who does what, in which
order.

## 5. Run the check on the draft

```sh
node tools/v2/check.mjs examples/v2/repair/first-draft.yaml
```

It reports 5 errors and 7 things to look at. Each one is a question for the
owner. These are three of them:

```text
CROSS_BOUNDARY org.example.workshop
  Desk asks for org.example.accept-price. Workshop has no wire for it, does not execute it, and does not list it in depends. No unit inside provides it.
NOTHING_WRITTEN org.example.repair-bicycle.tell
  The step reads /data/customer. No step of the procedure writes there.
NO_SCHEMA org.example.repair-bicycle
  The procedure has no schema of its context. Nothing says what it accepts and what it gives back.
```

| Finding | The question | The answer | In the document |
| --- | --- | --- | --- |
| `CROSS_BOUNDARY`, estimate and repair | Who does this? | The mechanic | The procedures are written in the mechanic, with a wire to it |
| `CROSS_BOUNDARY`, accept and tell | Who does this? | The customer, who is not part of the workshop | The root itself `depends` on the one and `triggers` the other |
| `NOTHING_WRITTEN` | How does the desk know whom to tell? | The customer leaves a name and a phone number | They are given at the start: the step reads `/parameters/customer` |
| `NO_SCHEMA` | What must be known about a bicycle, a customer, a price? | A description, the problem, a name, a phone, an amount | The schemas |

## 6. Look at each decision

The check does not read a sentence. A person does. Print the decisions of the
draft:

```sh
node tools/v2/describe.mjs examples/v2/repair/first-draft.yaml
```

```text
  org.example.repair-bicycle.sort  (Desk)
    Decides whether the customer must be asked.
    rule      Returns `repair` when the price is at most the limit, and `ask` when it is above.
    outcomes  repair, ask
    knows     price at /data/price, from org.example.repair-bicycle.start calls org.example.estimate-repair (no unit of the document)
```

Compare the rule with what the decision knows. The rule speaks of a limit.
Nothing gives the decision a limit. The owner said "not too expensive" and
has a number in mind. The number is a setting, so the operation retrieves it:

```yaml
retrieves: { limit: { $ref: schemas.yaml#/components/schemas/Amount } }
```

For every decision, ask three more things:

- What happens at the border, when the price is equal to the limit?
- Are these all the outcomes?
- Who may change the rule?

The answers go in `details` of the operation.

## 7. Ask what happens when no answer comes

For every step that waits, ask how long, and what follows. The owner did not
say what happens when the customer never answers. The check cannot know that
either: to wait without a limit is allowed.

The answer was: seven days, and then no repair.

```yaml
ask:
  definition: The desk asks the customer to accept the price and waits, seven days at most.
  redirects: [ answered ]
  error: tell
  within: P7D
```

Ask the same for work that fails, and for work that must not be done twice.
See [the error exit](step.md#the-error-exit-when-the-work-fails) and
[asking again](operation.md#when-an-operation-may-be-asked-again).

## 8. Check the finished document and show it

```sh
node tools/v2/check.mjs examples/v2/repair/sops.yaml
```

```text
ROOT_DEPENDS org.example.workshop depends org.example.accept-price
  Workshop is the root and depends on org.example.accept-price. It is unresolved in this root: whoever runs the system gives it.
examples/v2/repair/sops.yaml: 0 invalid, 0 error, 1 to look at
```

The one report is right: the customer answers from outside.

Then read the [pictures](../../examples/v2/repair/views.md) together with the
owner. The check says that the description holds together. Only the owner can
say that it describes the workshop.

## What to look out for

| You are about to write | Consider |
| --- | --- |
| A unit that only stores things | Name the thing on the operation that [stores or retrieves](operation.md#what-a-unit-keeps) it |
| An operation with "and then" in its definition | Two steps, or a procedure |
| "Check whether" as a step with one landing point | A step that routes, or an operation that returns what is wrong |
| A refusal, a "no", an empty result as an error | It is an outcome of the business: data. An error is the system not working |
| A person as something special | A person is a unit. Their work is an operation, with a limit on waiting |
| A look in one step and the change in a later one | [One operation](operation.md#operations-that-store-take-turns), when the two must hold together |
| A correction after a check | The corrected thing goes through the same check again |
