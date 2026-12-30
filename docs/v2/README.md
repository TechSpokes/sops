# SOPs 2.0

Version 2.0.0, the current version of SOPs.

It is complete and not locked. Until it is released, building an engine for it
may still correct it. After that, a change of the format gets a new
[version](document.md#version).

A SOPs document describes a system in YAML or JSON, in one file or in
[several](document.md#several-files):

- the **parts** of the system, and what each gives and asks for;
- what **happens**, in what order;
- each **piece of work** that someone must build.

It is written to be handed to whoever builds the system, a person or an
agent, and to be checked before anything is built.

## The idea

A part can use nothing unless it is named at its boundary. A unit names the
procedures it asks for. A step names the places it reads. An operation names
what it retrieves from what its unit keeps.

So a program can read a document and say what nobody provides: a procedure no
unit executes, a place no step writes, a setting nobody gives. Each of these
is a question for the owner of the process, found on paper.

## The whole format

Everything written is a **concept**: an `id`, a `name`, a `definition` in
plain language, optional `details` and an optional `schema`.

| Thing | What it is | Its own keys |
| --- | --- | --- |
| [Unit](unit.md) | A part of the system, with an outside and an inside | `procedures`, `provides`, `depends`, `triggers`, `units`, `wiring` |
| [Procedure](procedure.md) | A workflow that a unit executes | `steps`, `context` |
| [Step](step.md) | A slot in a procedure: asks for work, goes to the next step | `reads`, `writes`, `redirects`, `error`, `passes`, `expects`, `within`, `each`, `concurrency`, and one of `operation`, `calls`, `triggers` |
| [Operation](operation.md) | The work of a step, described for whoever builds it | `receives`, `returns`, `retrieves`, `stores`, `repeatable` |

Three sentences hold it together.

**A unit defines its procedures, a procedure defines its steps, and a step
defines its operation, unless it calls another procedure.** Zoom into an
operation and it is often a workflow: then it is a procedure, with a unit
that executes it.

**A step does one of four things:** it asks for an operation, it calls a
procedure and waits, it triggers a procedure and does not wait, or it moves
values. With one landing point it transforms. With several it routes, and
that is a [decision](decisions.md).

**Work has two exits:** data comes back, or the system did not work. An
outcome of the business is data.

## A small document

```yaml
sops: 2.0.0
id: org.example.office
name: Office
definition: An office that answers letters.

provides:
  - procedure: org.example.answer-letter
    definition: The office answers a letter.

units:
  - id: org.example.office.clerk
    name: Clerk
    definition: The person who answers letters.
    procedures:
      - id: org.example.answer-letter
        name: Answer letter
        definition: Writes the answer to a letter and has it filed.
        context:
          schema: { $ref: 'schemas.yaml#/components/schemas/AnswerLetterContext' }
        steps:
          start:
            definition: The clerk writes the answer.
            reads:  { letter: /parameters/letter }
            writes: { answer: /data/answer }
            redirects: [ file ]
            passes:  { $ref: 'schemas.yaml#/components/schemas/LetterGiven' }
            expects: { $ref: 'schemas.yaml#/components/schemas/AnswerGiven' }
            operation:
              definition: Returns an answer to the letter it receives.
          file:
            definition: The clerk has the answer filed and waits for its reference.
            reads:  { answer: /data/answer }
            writes: { reference: /data/reference }
            redirects: [ end ]
            calls: org.example.file-letter
          end: {}
          error: {}
    provides:
      - procedure: org.example.answer-letter
        definition: The clerk answers a letter.
    depends:
      - procedure: org.example.file-letter
        definition: The clerk asks for an answer to be filed and waits.

wiring:
  - procedure: org.example.answer-letter
    unit: org.example.office.clerk
    definition: Letters are answered by the clerk.
```

The clerk depends on filing a letter. Nothing in the office provides it. The
check says so, before anybody writes code:

```text
UNWRITTEN org.example.file-letter
  The procedure org.example.file-letter is named and written out nowhere in this root.
CROSS_BOUNDARY org.example.office
  Clerk asks for org.example.file-letter. Office has no wire for it, does not execute it,
  and does not list it in depends. No unit inside provides it.
```

The owner of the process answers: who files letters? The answer is a new
unit and a wire, or the word that filing is done outside the office.

## Pages

**The format.** These pages define what a document is and what it means.

| Page | Says |
| --- | --- |
| [Document](document.md) | The file: its form, its schemas, its version |
| [Concept](concept.md) | What everything written has in common |
| [Unit](unit.md) | Parts, what they give and ask, and who executes what |
| [Procedure](procedure.md) | A workflow, from outside and from inside |
| [Step](step.md) | Reading, passing, writing, routing, waiting, several at once |
| [Operation](operation.md) | The work handed to a builder, what a unit keeps, asking again |
| [Context](context.md) | The data of one run, and the error |
| [Log](log.md) | The record of what was executed |
| [Check](check.md) | The findings, their codes and their levels |
| [Glossary](glossary.md) | One word, one meaning |

**Reading a document.** These pages add no rule. They say what follows from
a document that is written by the pages above.

| Page | Says |
| --- | --- |
| [Describe a business](describe.md) | From a business told in plain words to a document that passes the check |
| [Decisions](decisions.md) | What a decision is made of, and the information it needs |
| [Where a system runs](host.md) | What is not in a document, and what a document needs from the place that runs it |

**Around the format.** Not part of the format.

| Page | Says |
| --- | --- |
| [Examples](examples.md) | Five complete systems |
| [Pictures](views.md) | What the reference tools draw from a document, and the formats they write |

## Which text wins

1. These pages define the format.
2. The [cases, the examples](check.md#the-cases) and the
   [runs](host.md#the-runs-an-engine-must-reproduce), with what each must
   produce, are the authority for a program that reads the format or runs a
   document.
3. The published schemas write the form down for programs. Where a schema and
   a page differ, the page is right.
4. The tools are examples: one way to read, check and run a document.

## Reference tools

They need Node.js 24 and no network.

| Tool | Does |
| --- | --- |
| `node tools/v2/check.mjs <document>` | Reports the findings of a document |
| `node tools/v2/describe.mjs <document>` | Prints what the document needs from where it runs, and every decision |
| `node tools/v2/describe.mjs <document> <step>` | Prints the operation of a step, complete, for its implementer |
| `node tools/v2/files.mjs split <document> <folder>` | Writes [one file for each unit](document.md#apart-and-together-again) |
| `node tools/v2/files.mjs combine <document> <file>` | Writes a document and all its files into one |
| `node tools/v2/views.mjs <document>` | Prints the [pictures](views.md) of the document as one Markdown page: the system, each procedure, each decision |
| `node tools/v2/bpmn.mjs <document> <procedure id>` | Prints one procedure as a BPMN 2.0 file |
| `tools/v2/run.mjs` | A small engine, used by the tests to run the examples. It keeps everything in memory |

## Earlier versions

Versions 1.0, 1.1 and 1.2 describe one workflow as states and transitions.
They are frozen, and their pages, schemas and tools are unchanged. Version
2.0 is another format, with another aim: to describe a whole system so that
it can be checked and built. It does not extend them. Their
[index](../README.md) is kept for those who use them.
