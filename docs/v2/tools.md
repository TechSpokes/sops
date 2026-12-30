# Tools

The reference tools read a document and tell what is in it. They are not part of
the format: another program can do the same.

They need Node.js 24 and `npm ci --ignore-scripts`. Run them from the root of this
repository. They use no network, change no document, and give the same output for
the same document.

## Which tool when

| You want to | Use |
| --- | --- |
| Know what to ask before you write, build or run something | [`clarify.mjs`](#ask-before-the-work-starts) |
| Find what is wrong or missing | [`check.mjs`](#check-a-document) |
| Go through the decisions with the owner, or see which settings are needed | [`describe.mjs`](#describe-a-system) |
| Give one operation to a builder | [`describe.mjs` with a step](#describe-one-operation) |
| Let several people or agents build at the same time | [`files.mjs`](#split-a-document-and-combine-it-again) |
| Show the system to someone who does not read YAML | [`views.mjs`](#draw-a-system) |
| Open a procedure in a process modelling tool | [`bpmn.mjs`](#write-a-procedure-for-a-modelling-tool) |

Each section below says first what the tool is for, then when to use it, and then
what it does not tell.

## The order of the work

1. Print what to ask about a unit, a procedure, a step and an operation, and ask
   the owner of the process.
2. Describe the units and the steps from the answers.
   [Describe a business](describe.md) shows how. Check the document after each
   change, and print the questions that are still open.
3. Print the decisions, and compare each rule with what the decision knows.
4. Draw the pictures, and let the owner say whether it is their process.
5. Give each operation to whoever builds it. When several build at the same time,
   split the document first.
6. Check the whole system again. Combine the files if you want one.

## Ask before the work starts

```sh
node tools/v2/clarify.mjs step --as writer
node tools/v2/clarify.mjs examples/v2/repair/first-draft.yaml repair-bicycle.start --as writer
```

The first command prints every question about one kind of thing: `unit`, `procedure`,
`step` or `operation`. Use it before there is a document.

The second prints the questions about one thing of a document and everything inside it.
It leaves out what the document answers. Without a name it asks about the whole
document. The end of a name is enough.

```text
org.example.repair-bicycle.start
  open  NOBODY: org.example.estimate-repair
    Who does this?
    Answer in: a unit with this procedure, and the way to it in `depends` or `triggers`, and `wiring`
```

`--as` says whose work it is. Without it, the questions of all three are printed.

| Role | Asks before it |
| --- | --- |
| `writer` | describes the system |
| `builder` | writes an operation |
| `operator` | sets the system up and runs it |

`open` means that the document has a place for the answer, and nothing is there. `read`
means that the answer can only be in a sentence. Look for it there first, and ask when
you do not find it.

An open question is not a finding: a document can pass the check and wait for ever for
a program that does not answer. The answer can also be that it is right as it is.

It does not know the business, so it cannot ask what is special about it. The questions
are in `tools/v2/questions.yaml`.

## Check a document

```sh
node tools/v2/check.mjs examples/v2/refund/sops.yaml
```

The check finds what is wrong or missing: a procedure nobody does, a value nobody
gives, data that cannot fit.

Use it after each change, before anything is built, and in every automatic build. It
ends with 0 when the document passes, and with 1 when it does not.

It does not tell whether a rule is right, because it does not read sentences.
[Check](check.md) explains every finding.

## Describe a system

```sh
node tools/v2/describe.mjs examples/v2/refund/sops.yaml
```

This lists what the system needs from the place where it runs: what can be started,
how many operations must be built, and which settings must be given. Then it lists
every decision, with its rule, its outcomes, and where each thing it knows comes from.

Use it with the owner, to go through the decisions one by one. Use it again before the
first run, to see which settings are still to be given.

It does not tell whether the document holds together. A draft with findings is
described as it is, so run the check first.

## Describe one operation

```sh
node tools/v2/describe.mjs examples/v2/refund/sops.yaml org.example.handle-refund.sort
```

This prints one operation, complete: what it must do, what it receives and returns, and
what it uses of the things its unit keeps. That is the assignment for whoever builds
it.

Use it when an operation is given to a person or an agent. Give the file of the schemas
with it, because the operation refers to them.

It does not tell what comes before and after the operation. An operation is written so
that its implementer does not need that.

## Split a document and combine it again

```sh
node tools/v2/files.mjs split examples/v2/refund/sops.yaml parts
node tools/v2/files.mjs combine parts/sops.yaml refund.yaml
```

`split` writes each unit in a file of its own, and says at its boundary what goes out
and what must come back. `combine` makes one file of them again.
[Several files](document.md#split-a-document-and-combine-it-again) explains both.

Use `split` when several people or agents build at the same time. Each takes one unit,
and needs only its file and `schemas.yaml`. Use `combine` to send or store a system as
one file.

Neither tells whether the files still fit each other after somebody has changed one.
Check `parts/sops.yaml` for that.

Neither overwrites anything. `split` needs an empty folder, and `combine` a file that is
not there yet.

## Draw a system

```sh
node tools/v2/views.mjs examples/v2/refund/sops.yaml
```

This draws the system, each procedure and each decision, on one Markdown page that
GitHub shows as pictures. Add `> system.md` to write the page to a file.

Use it to talk with people who do not read YAML, and to see at once who asks whom. With
`--json` it prints the same as data, for a program that draws in its own way.

It does not show everything that is in the document. The page about
[pictures](views.md) says what each one shows.

## Write a procedure for a modelling tool

```sh
node tools/v2/bpmn.mjs examples/v2/refund/sops.yaml org.example.handle-refund
```

This writes one procedure as a BPMN 2.0 file, the format of process modelling tools.

Use it when a company keeps its processes in such a tool, or when somebody wants to see
one there.

The file holds no schemas and nothing of the rest of the system. A change made in the
modelling tool does not come back into the document.

## The small engine of the tests

`tools/v2/run.mjs` runs a document with the code it is given. It is a module for the
tests of this repository, not a command. It shows what a sentence about running means,
and it proves that the examples run.

Use it when you [write an engine](host.md#the-runs-an-engine-must-reproduce) and want to
compare.

Do not use it for real work. It keeps everything in memory, and a crash loses it.
