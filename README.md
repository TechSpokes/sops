# SOPs • A business described so that it can be checked and built

SOPs is a format for describing how a business or a system works, in YAML or
JSON:

- the parts of the system, and what each gives and asks for;
- what happens, in what order;
- each piece of work that someone must build.

A program reads the document and says what nobody provides, before anything is
built. The document is then handed to whoever builds the system, a person or an
agent.

This repository holds the specification, JSON Schemas, examples and offline
reference tools. It contains no production engine.

## When to use it

It helps most when:

- several parties do the work: people, programs, AI models and outside
  services, and each must know what the others need from it;
- several people or agents build at the same time, and what they build must
  fit together;
- the decisions matter: who decides, by which rule, and on what information;
- work waits or fails: an approval that takes days, a payment whose answer
  is lost;
- somebody must agree first, who knows the business and does not read code.

It is more than you need for one function, a script that one person writes and
runs, or a schedule. It does not describe screens, and it does not replace the
design of a database.

It cannot say that a process is the right one. It says that the description
holds together, and [what the check does not see](docs/v2/check.md#what-the-check-does-not-do).

## Version 2.0 is current and not released yet

The current version is 2.0. Start at [its pages](docs/v2/README.md).

It is complete and not locked: until it is released, building an engine for it
may still correct it. After that its files stay byte for byte, as those of the
[earlier versions](#earlier-versions) do.

## Try it

Use Node.js 24 and npm from the repository root.

```sh
npm ci --ignore-scripts
node tools/v2/check.mjs examples/v2/refund/sops.yaml
node tools/v2/describe.mjs examples/v2/refund/sops.yaml
```

The first command checks the document of a support team that handles
refunds, and prints `0 invalid, 0 error, 0 to look at`. The second prints
what that system needs from the place where it runs, and every decision in
it with the information the decision uses.

The tools use synthetic data. They require no API keys, network or running
service. `npm test` runs every test of the repository.

## What a decision looks like in a document

One step of the refund example decides who must confirm a refund. It names
what it reads, where it can go, and the work that someone must build.

```yaml
sort:
  definition: Decides who must confirm the proposal.
  reads: { proposal: /data/proposal }
  writes: { route: /data/route }
  redirects: [ refuse, approve, pay ]
  passes: { $ref: schemas.yaml#/components/schemas/ProposalGiven }
  operation:
    definition: Returns `refuse` when the proposal refuses, `pay` when the amount is at most the limit, and `approve` when it is above.
    details: The limit is set by the business. An amount equal to the limit needs no approval.
    retrieves: { limit: { $ref: schemas.yaml#/components/schemas/Amount } }
```

The second command above reports this decision with the origin of each thing
it knows:

```text
org.example.handle-refund.sort  (Refund desk)
  Decides who must confirm the proposal.
  rule      Returns `refuse` when the proposal refuses, `pay` when the amount is at most the limit, and `approve` when it is above.
  outcomes  refuse, approve, pay
  knows     proposal at /data/proposal, from org.example.handle-refund.draft calls org.example.propose-decision (Assistant)
  knows     limit, kept by Refund desk. No operation stores it: it must be given
```

Nothing in the system stores the limit, so somebody must give it before the
first run. The check finds such things by reading.

## Five examples

| Example | What to look at |
| --- | --- |
| [Coffee shop](examples/v2/coffee-shop/sops.yaml) | People at a counter: ten units, calls that wait and triggers that do not |
| [Refund](examples/v2/refund/sops.yaml) | A decision with a person in the middle, a time limit, and a payment that is never made twice |
| [Onboarding](examples/v2/onboarding/sops.yaml) | Teams working at the same time, and a wait for a date |
| [Customer sync](examples/v2/sync/sops.yaml) | A job with no person: a loop over pages, several items at once |
| [Bicycle repair](examples/v2/repair/sops.yaml) | The smallest one, written [step by step](docs/v2/describe.md) from what the owner tells |

Each is [described on one page](docs/v2/examples.md), and each folder holds
what its document must tell.

## Pictures of a system

A document can be drawn: the system, each procedure, each decision, and one
run from its log. The pictures are generated and add nothing to the document.

```sh
node tools/v2/views.mjs examples/v2/refund/sops.yaml
node tools/v2/bpmn.mjs examples/v2/refund/sops.yaml org.example.handle-refund
```

The first command prints a Markdown page with the pictures as Mermaid text,
which GitHub draws: see [the page of the refund example](examples/v2/refund/views.md).
The second prints one procedure as a BPMN 2.0 file, for a process modelling
tool. [Pictures](docs/v2/views.md) says what each shows and what each format
can hold.

## Choose your next step

- Describe a business. Follow [one small business](docs/v2/describe.md) from
  plain words to a document that passes the check. For the details, read the
  [overview](docs/v2/README.md),
  [unit](docs/v2/unit.md), [procedure](docs/v2/procedure.md),
  [step](docs/v2/step.md) and [operation](docs/v2/operation.md). When you are not
  sure which one fits, see [which one to write](docs/v2/README.md#which-one-to-write).
- Capture a decision. Read [what a decision is made of](docs/v2/decisions.md).
- Let an agent do it. Open this repository with your agent and ask it to describe
  your process. The skill [`sops-describe`](skills/sops-describe/SKILL.md) tells
  it how.
- Understand a finding. Read [the check](docs/v2/check.md).
- Show a system to someone. Read [pictures](docs/v2/views.md).
- Build a system that is described. Read [the order of the work](docs/v2/tools.md#the-order-of-the-work)
  and what each tool is for.
- Write a program that reads the format. The [cases](conformance/v2) and
  the examples, with what each must produce, are the authority. See
  [which text wins](docs/v2/README.md#which-text-wins).
- Write an engine. Read [where a system runs](docs/v2/host.md), then
  reproduce the [fourteen runs](conformance/v2/README.md#runs).

## Earlier versions

Versions 1.0, 1.1 and 1.2 describe one workflow, written as steps and
compiled to a plan. They are released and frozen: their schemas, examples,
vectors and tools stay as they are, for those who use them. Start at their
[index](docs/README.md).

Version 2.0 is another format and does not extend them. A workflow of
versions 1 is not a 2.0 document.
