# Examples

Five systems, each a complete document with its schemas. They were chosen to
be unlike each other: people at a counter, a decision with a person in the
middle, teams working at the same time, a job with no person at all, and a
small workshop that is written step by step.

| You want to see | Take |
| --- | --- |
| How a first document is written | [Bicycle repair](#bicycle-repair-a-first-document-step-by-step) |
| Decisions, a person, a model and money in one process | [Refund](#refund-decisions-a-person-a-model-and-money) |
| Many units that work together | [Coffee shop](#coffee-shop-many-units-that-work-together) |
| Work at the same time | [Onboarding](#onboarding-work-at-the-same-time) |
| A job that nobody starts by hand | [Customer sync](#customer-sync-a-job-without-a-person) |

Each folder under [`examples/v2`](../../examples/v2) holds:

| File | Holds |
| --- | --- |
| `sops.yaml` | The document |
| `schemas.yaml` | Its schemas |
| `expected.json` | What the document must tell: its findings, and the derived lists |
| `implementations.mjs` | Stand-ins for its operations, to run it |
| `views.md` | Its [pictures](views.md): the system, each procedure, each decision and one run. Generated |
| `<procedure id>.bpmn` | Each procedure that can be started from outside, as BPMN 2.0. Generated |

The stand-ins are not part of the specification. They let the
[reference engine](README.md#reference-tools) run the document, in
`test/v2-run.test.mjs`.

## Coffee shop: many units that work together

[`examples/v2/coffee-shop`](../../examples/v2/coffee-shop). A customer orders
a drink, pays, gets a receipt, and collects the drink when it is called.

Ten units: the customer, the staff and their equipment. It shows:

- Units and wires. The cashier depends on taking a payment and does not
  know the terminal. The shop wires one to the other.
- Call and trigger. The cashier waits for the payment, and does not wait
  for the drink to be made.
- What units keep. The register keeps the orders and the price list, the
  counter keeps the drinks that wait, the customer keeps the receipt. No unit
  exists only to store.
- A setting. No operation stores the price list. The document says by
  itself that it must be given.
- One at a time. Two orders recorded at the same moment get two numbers.
- An outcome is not an error. A refused card ends the order. The
  procedure returns normally.

## Refund: decisions, a person, a model and money

[`examples/v2/refund`](../../examples/v2/refund). A customer asks for money
back. An AI model proposes a decision, a person approves above a limit, and
the refund is paid once.

It shows:

- Three decisions, each with its rule, its outcomes and the information
  it is taken on. See [decisions](decisions.md).
- A model as a unit. The assistant proposes. The step that routes
  decides who confirms.
- A person as a unit, and a limit on waiting. The team lead has three
  days. After that the step takes its own error exit, and the customer is
  told.
- Work that must not happen twice. Paying is not repeatable. When the
  payment gives no answer, the next step looks up whether it was paid, and
  pays again only when it was not.
- Work that is safe to ask again. Looking up an order and asking the
  model are marked `repeatable`.
- An error that is handled stays in the context.

## Onboarding: work at the same time

[`examples/v2/onboarding`](../../examples/v2/onboarding). A company takes on
a new employee. IT, a technician and finance work at the same time. The
welcome is sent on the first day.

It shows:

- Different work at once. One step calls three procedures and waits for
  all of them.
- Waiting until a date. It is an operation that returns when the day has
  come. The format has no word for it and needs none.
- A limit that passes. When the laptop does not come within two weeks,
  the run ends with an error. The account that was created stays: work is not
  undone.

## Customer sync: a job without a person

[`examples/v2/sync`](../../examples/v2/sync). A job copies the customers that
changed in one system into another, page by page.

It shows:

- A loop. A step goes back to an earlier step until there is no next
  page.
- Once per item. Each customer of a page is saved, five at a time.
- A failure turned into an outcome. A customer the billing system refuses
  does not stop the others: the procedure that saves handles its own error
  and returns `refused`.
- A thing kept across runs. The time of the last sync is retrieved at the
  start and stored at the end.
- A run nobody asks for by hand. When the job runs is not in the
  document. See [where a system runs](host.md).

## Bicycle repair: a first document, step by step

[`examples/v2/repair`](../../examples/v2/repair). A workshop says what a repair
costs, asks the customer when it is above a limit, and repairs the bicycle.

It is the example of [describe a business](describe.md). It shows:

- A first draft. `first-draft.yaml` holds what the owner told, before the
  holes were found.
- A customer outside the system. The root depends on the answer of the
  customer, and `passes` and `expects` of the step say what is asked and what
  must come back.
- No answer. After seven days without an answer, the customer is told
  that nothing was repaired.

## What the examples are for

They are the proof that the format says what these five need, and they are
part of the [authority](check.md#the-cases-that-every-checking-program-must-pass) for a program that reads the
format: each `expected.json` says what such a program must find and derive.
