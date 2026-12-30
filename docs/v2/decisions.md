# Decisions

A business process is mostly its decisions: who decides, on what
information, by which rule, with which outcomes.

The specification has no special thing for a decision. A decision is a
[step](step.md) that routes. This document says what such a step tells, and
what can be derived from it.

## What a decision is made of

| Question | Answered by |
| --- | --- |
| What is decided | The `definition` of the step |
| Who decides | The unit that executes the procedure |
| On what information | The `reads` of the step, and what its operation `retrieves` |
| By which rule | The `definition` and the `details` of its operation |
| With which outcomes | The `redirects` of the step |
| What was decided, in one run | The place the step `writes`, and the log |

```yaml
sort:
  definition: Decides who must confirm the proposal.
  reads: { proposal: /data/proposal }
  writes: { route: /data/route }
  redirects: [ refuse, approve, pay ]
  passes: { $ref: 'schemas.yaml#/components/schemas/ProposalGiven' }
  operation:
    definition: Returns `refuse` when the proposal refuses, `pay` when the amount is at most the limit, and `approve` when it is above.
    details: The limit is set by the business. An amount equal to the limit needs no approval.
    retrieves:
      limit: { $ref: 'schemas.yaml#/components/schemas/Amount' }
```

The rule is written in plain language. Its implementation is code, a table,
a person or a model. Whatever it is, what comes back must be one of the
outcomes, or the step takes its error exit.

## What a decision may know

A decision can use only what its step reads and what its operation retrieves.
Nothing else reaches the operation. What a decision needs is therefore
written, and it can be checked before anything is built:

- a place the step reads must be named by the schema of the context;
- a place under `/data` must be written by a step that can run before the
  decision;
- a kept thing that no operation stores must be given by whoever runs the
  system.

The first two are findings of the [check](check.md): `UNNAMED_PLACE` and
`NOTHING_WRITTEN`. The third is in the list of
[what the document needs](host.md#what-a-document-needs).

## Where the information comes from

Each place a decision reads is traced back to the steps that write it, and
through them to the work: an operation, or a procedure and the unit that
executes it.

`node tools/v2/describe.mjs <document>` prints every decision of a document:

```text
org.example.handle-refund.sort  (Refund desk)
  Decides who must confirm the proposal.
  rule      Returns `refuse` when the proposal refuses, `pay` when the amount is at most the limit, and `approve` when it is above.
  outcomes  refuse, approve, pay
  knows     proposal at /data/proposal, from org.example.handle-refund.draft calls org.example.propose-decision (Assistant)
  knows     limit, kept by Refund desk. No operation stores it: it must be given
```

This reads: the refund desk decides between three outcomes. It decides on a
proposal that the assistant made, and on a limit that the business sets.

## How the reason of a decision is kept

The context is data, and the reason travels in it. A step that proposes or
approves writes its reason next to its answer:

```yaml
proposal:
  decision: refund
  amount: 2400
  reason: The customer did not get what was paid for.
```

The schema of the context says whether a reason is required. The log says
which step ran, for which unit, and when.

## What nobody checks about a decision

It does not check that a rule is right, or that the outcomes cover every
case. A rule written in a sentence is read by a person. The check proves that
the information is there, that the outcomes are the only exits, and that
every outcome leads somewhere.
