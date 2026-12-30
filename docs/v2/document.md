# Document

A document is one file that holds one [unit](unit.md): a whole system, or a
part of one that has its own file.

## The form of a document

A document is written in YAML 1.2 or in JSON. It holds one root unit. What the
root encloses is written inside it, or in
[documents of their own](#a-system-in-several-files).

| Key | Holds |
| --- | --- |
| `sops` | The version of this specification: `2.0.0`. Required |
| The keys of a unit | The root: `id`, `name`, `definition`, and whatever a unit holds |
| `components` | Optional. Schemas written in the document, under `components.schemas`. It holds nothing else |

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
        definition: Writes the answer to a letter.
        context:
          schema: { $ref: 'schemas.yaml#/components/schemas/AnswerLetterContext' }
        steps:
          start:
            definition: The clerk writes the answer.
            reads:  { letter: /parameters/letter }
            writes: { answer: /data/answer }
            redirects: [ end ]
            passes:  { $ref: 'schemas.yaml#/components/schemas/LetterGiven' }
            expects: { $ref: 'schemas.yaml#/components/schemas/AnswerGiven' }
            operation:
              definition: Returns an answer to the letter it receives.
          end: {}
          error: {}
    provides:
      - procedure: org.example.answer-letter
        definition: The clerk answers a letter.

wiring:
  - procedure: org.example.answer-letter
    unit: org.example.office.clerk
    definition: Letters are answered by the clerk.
```

This is a whole document: one unit that executes one procedure of one step.

## One file or several

Keep one file while one person or agent works on the system, and it can be
read in one go.

Write each unit in a file of its own when several work at the same time, or
when the document is too long to read for a change in one unit. See
[several files](#a-system-in-several-files).

Write the schemas in a file beside it as soon as there are more than a few.
The tools made for OpenAPI can then read them.

## What is in a document, and where it is defined

| Thing | Written in | Defined in |
| --- | --- | --- |
| The parts of the system, and what each gives and asks | Units, interactions, wires | [Unit](unit.md) |
| What happens, in what order | Procedures and their steps | [Procedure](procedure.md), [step](step.md) |
| Each piece of work someone must build | Operations | [Operation](operation.md) |
| The data of one run | The schema of a context | [Context](context.md) |

Everything written is a [concept](concept.md): it has an `id`, a `name` and a
`definition` in plain language.

## Schemas say what data looks like

A schema says what a thing is as data. A document refers to schemas. It does
not hold their rules in another form: what a schema accepts is accepted, and
nothing else in the document refuses it.

A reference is an object with `$ref`, as
[OpenAPI](https://spec.openapis.org/oas/v3.2.0.html) writes it. It names a
place in the document itself, or in another file. A path is relative to the
file that holds the reference.

```yaml
schema: { $ref: '#/components/schemas/Letter' }               # in this document
schema: { $ref: 'schemas.yaml#/components/schemas/Letter' }   # in a file next to it
```

Schemas are [JSON Schema 2020-12](https://json-schema.org/draft/2020-12),
the dialect of OpenAPI 3.1 and later. A file of schemas can be an OpenAPI
document with no paths, so that the tools made for OpenAPI read it.

A definition says what a value is. The schema enforces it, and `format` is part
of the schema: a value that is not in the format is refused.

```yaml
Day:
  description: The day the work starts.
  type: string
  format: date        # 2030-02-31 is refused: there is no such day
```

This holds for the formats that
[JSON Schema defines](https://json-schema.org/draft/2020-12/json-schema-validation#section-7.3),
such as `date`, `email` and `uri`. JSON Schema leaves it to each program
whether `format` is enforced, and many programs ignore it unless they are told
to. A program that runs a document turns it on. The reference tools use
the package `ajv-formats`. For a format it does not have, such as `iri`, they
print a warning and do not check the value.

The format reads three kinds of schema: the schema of a
[context](context.md), the schemas of what a [step](step.md) passes and
expects, and the schemas of what a [unit keeps](operation.md#what-a-unit-keeps).
The `schema` of any other thing, such as a unit or a procedure, is for
whoever reads the document and builds from it. The check asks only that the
reference leads to a schema.

## Unknown keys are refused

A key that the format does not have is refused. A document is not extended
with keys of its own: a sentence that matters goes in `details`.

## Published schemas

| Schema | Describes |
| --- | --- |
| [`schemas/unit/2.0.0.schema.json`](../../schemas/unit/2.0.0.schema.json) | The form of a document |
| [`schemas/context/2.0.0.schema.json`](../../schemas/context/2.0.0.schema.json) | The keys every context has |
| [`schemas/log/2.0.0.schema.json`](../../schemas/log/2.0.0.schema.json) | A log entry |

The schema of the form says which keys exist and what each may hold. What
relates one part of a document to another, a wire to its unit or a step to
its landing point, is said by the [check](check.md).

Each published schema has an `$id`. A schema in any folder refers to a
published schema by that `$id`:

```yaml
Context:
  allOf:
    - $ref: https://sops.me/specification/2.0.0/schemas/context.schema.json
    - properties:
        authority: { type: string }
```

The address holds the version first and then what belongs to it:
`https://sops.me/specification/<version>/schemas/<name>.schema.json`. Other
parts of a version can later stand beside `schemas`.

The `$id` is a name, not a place to download from. A program that reads
documents has the published schemas with it, and fetches nothing.

## A system in several files

A small system fits in one file. A large one is cut along its units: a unit
can be written in a document of its own, and the unit that encloses it
refers to that file.

```yaml
sops: 2.0.0
id: org.example.office
name: Office
definition: An office that answers letters.
units:
  - $ref: files/clerk.yaml
  - $ref: files/archive.yaml
```

- The reference names a file, relative to the file that holds it, without a
  fragment.
- The file is a complete document, with its own `sops`. The unit it holds
  can again refer to other files.
- The system means the same as if the unit were written in place of the
  reference. An `id` and a `name` are unique in the whole system.
- A reference inside a file is relative to that file. `#/components/schemas`
  is the `components` of the same file.

Only a unit has a file of its own. A unit is the part that says at its
boundary what it gives and what it asks for, so the people who write one file
do not need to read the others. The [check](check.md) works on both levels.
On one file, it reports what that unit asks from its outside. On the whole
system, it reports what nobody answers.

Schemas may be in files that several documents share.

### Split a document and combine it again

Nobody has to cut a document by hand. One command writes a file for each
unit, and another makes one file of them:

```sh
node tools/v2/files.mjs split office.yaml parts
node tools/v2/files.mjs combine parts/sops.yaml office-2.yaml
```

The folder `parts` holds the root in `sops.yaml`, all schemas in
`schemas.yaml`, and each unit in a file of its own. A unit's file and
`schemas.yaml` are all that is needed to work on that unit.

One thing is added on the way. A step that asks another unit for a procedure
often says nothing about the data: it is in the context of that procedure,
which is now in another file. `split` writes it on the step, in `passes` and
`expects`. The step then holds both what it gives and what it needs back, and
the unit can be checked, built and tried before the others exist.

So several people or agents can each take a unit and work at the same time:

1. Check the whole system, and split it.
2. Each one works on one unit, and checks its file alone.
3. Put the files back in the folder and check `sops.yaml`. When a unit no
   longer gives what another needs, the finding names the step.
4. Go on with the files, or combine them.

A change at the boundary of a unit concerns the others. A file that is
checked alone cannot show that. The check of the whole system does.

## The version a document names

`sops: 2.0.0` names this specification. A document names exactly the version
it is written in. A later version has its own number and its own schema
files. Once this one is released, its schemas, cases, runs and examples stay
as they are.

Version 2.0 is another format than the workflows of versions 1.0, 1.1 and
1.2. A document of one is not a document of the other, and nothing of
versions 1 changes.
