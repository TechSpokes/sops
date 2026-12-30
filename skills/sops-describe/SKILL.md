---
name: sops-describe
description: Describe a business process or a software system as a SOPs 2.0 document (sops.yaml) that can be checked before anything is built. Use when asked to describe, model, write down or plan a process, workflow, procedure or system so that people or agents can build it, to write or correct a sops.yaml, to find out what to ask before such work starts, to find what is missing in one, to explain a finding of the check, to go through the decisions of a process with its owner, or to split a system so that several builders can work at once. Not for changing the SOPs format itself, for SOPs workflows of version 1, for running a finished document, or for a single function or short script.
---

# Describe a system with SOPs

## Goal

The result is a document that a person or an agent can build from without asking you. It says who takes part, what each gives and asks for, what happens in what order, who decides by which rule, and what happens when something fails.

A program checks the document. So a missing answer is found while it costs one question, and not after the code is written.

## When not to use it

- For one function or a short script, write the code. The document would be longer.
- To change the format, its schemas or its tools, follow `AGENTS.md`.
- To run a document you need an engine. This repository has none for real work.

## Prepare

You need Node.js 24. Run this once in the root of this repository. Without it, every tool ends with `Cannot find package 'ajv'`.

```sh
npm ci --ignore-scripts
```

Keep the user's document in the user's own project. The tools read a file from any folder. Below, `sops.yaml` stands for its path.

Copy [`assets/start.yaml`](assets/start.yaml) to begin. It is a small complete document that passes the check. Change it, and do not write the form from memory.

## The way of working

1. Let the owner tell the process in plain words. Do not complete silently what is unclear.
2. Before you write a kind of thing for the first time, print the questions about it. Ask the owner those that the story does not answer, a few at a time.
3. Write the units: whoever or whatever acts. A person, a team, a program, an AI model and an outside service are all units.
4. Write what each unit can be asked for, as procedures. Connect them with `provides`, `depends`, `triggers` and `wiring`.
5. Write the steps of one procedure, then the next. Give each decision a rule that somebody else could apply.
6. Run the check after each change, and handle the findings as described below.
7. Print the questions about each procedure, and ask those that are still open.
8. Print the decisions, and go through each rule with the owner.
9. Draw the pictures, and let the owner say whether this is their process.
10. Hand over the operations to whoever builds them.

[Describe a business](../../docs/v2/describe.md) shows this way on a bicycle workshop, from the owner's words to the finished document. Read it before your first document.

## The commands

Run them from the root of this repository. They change nothing in the document.

### Know what to ask

```sh
node tools/v2/clarify.mjs unit --as writer
node tools/v2/clarify.mjs sops.yaml request-leave --as writer
```

The first prints the questions about every `unit`, `procedure`, `step` or `operation`. Use it before you write.

The second leaves out what the document answers already. `open` means that the document does not say it. `read` means that a program cannot tell: look in the sentences first. Ask in the words of the owner, and not in the words of the format.

With `--as builder` it prints what a builder will ask. Answer that in the document before you hand over an operation.

### Find what is missing

```sh
node tools/v2/check.mjs sops.yaml
```

Use this instead of reading the document again. It follows every procedure to whoever does it and every value to where it comes from, which is easy to miss by eye. It ends with 0 when the document passes.

### Go through the decisions

```sh
node tools/v2/describe.mjs sops.yaml
```

This lists each decision with its rule, its outcomes and what it knows. Compare the three. A rule that speaks of something the decision does not know cannot be followed, and the check does not see that.

It also lists the settings that somebody must give, and what the system needs from outside.

### Show the process to its owner

```sh
node tools/v2/views.mjs sops.yaml > system.md
```

The page holds Mermaid pictures. Use it with people who do not read YAML.

### Give one operation to a builder

```sh
node tools/v2/describe.mjs sops.yaml org.example.request-leave.start
```

The name is the `id` of the procedure and the key of the step. The output is the whole assignment. Give the schemas with it, and the builder does not have to read the rest of the system.

### Let several builders work at once

```sh
node tools/v2/files.mjs split sops.yaml parts
```

Each builder takes the file of one unit and `parts/schemas.yaml`. Check `parts/sops.yaml` when the parts come back: only that shows whether they still fit. `node tools/v2/files.mjs combine parts/sops.yaml whole.yaml` makes one file again.

## What to do with a finding

Correct a mistake of form yourself, such as a wrong key or a misspelled name.

Take everything else to the owner as a question. `CROSS_BOUNDARY` means that nobody does a piece of work, so ask who does it. Do not invent a unit, a rule or a limit to make a finding go away. When the owner cannot be asked, choose the simplest answer, and write it down as an assumption.

Keep the assumptions and the open questions in `open-questions.md` beside the document. Whoever builds the system needs them, and does not see your report.

[Check](../../docs/v2/check.md) explains every code. Search it for the code and do not read it whole.

## Mistakes that are easy to make

- `steps` is an object with the names of the steps as keys, and not a list. The check only says `must be object`.
- Every procedure needs the steps `start`, `end` and `error`. The last two are `{}`.
- A refusal, a "no" or an empty result is an answer and not an error. Return it as data and decide what follows. `error` is for work that could not be done.
- An operation that decides returns the name of the next step, as its `redirects` list them.
- One operation does one piece of work. When its definition needs "and then", write two steps.
- A step that asks another unit names the procedure in `calls`, and its unit names it in `depends`.
- Use `calls` when the answer or the success matters. With `triggers`, the step that asks never learns of a failure. When somebody must know, let the `error` of a step in the triggered procedure lead to a step that tells them.
- A limit or a price list that nobody stores is a setting: name it in `retrieves`, and do not write its value into the rule.
- A wait for a person needs `within`, or the process can wait for ever.
- "A person decides what happens" is not finished. Ask which answers are possible and what follows each.

## Which page to read when

Do not read all pages before you start. Open one when you need it.

| You need to | Read |
| --- | --- |
| Choose between a unit, a procedure, a step and an operation | [Which one to write](../../docs/v2/README.md#which-one-to-write) |
| Write a step that waits, repeats, decides or handles an error | [Step](../../docs/v2/step.md#what-it-is-for) |
| Wait until a date | [Onboarding](../../docs/v2/examples.md#onboarding-work-at-the-same-time): an operation that returns on that day |
| Do something when no answer came in time | [The error exit](../../docs/v2/step.md#the-error-exit-when-the-work-fails) |
| Use the time now in a rule | [What an operation may use](../../docs/v2/operation.md#what-an-operation-may-use) |
| Keep something from one run to the next | [What a unit keeps](../../docs/v2/operation.md#what-a-unit-keeps) |
| Say what data looks like | [Schemas](../../docs/v2/document.md#schemas-say-what-data-looks-like) |
| See a larger system of the same kind | [Examples](../../docs/v2/examples.md) |

## Finished when

- The check ends with 0, and each finding it still reports has an answer.
- The owner has confirmed each decision, or your report names it as not confirmed.
- Every operation has a definition that somebody who does not know the business can build from.

- Each question that `clarify.mjs` calls open is answered, or it stands in `open-questions.md`.
- `open-questions.md` holds what you assumed and what only the owner can answer.

Tell the user where the document is, what you assumed, which questions are open and which settings somebody must give. Say also that the check proves that the description holds together, and not that it is the right process.
