# Prompts to try the skill with

Use these prompts after a change of `skills/sops-describe`. Give each one to a new agent that has only this repository, and read what it did, not only its answer. The tests prove that the commands run. Only this shows whether an agent follows the skill.

## The skill must be used

### Describe a process

> Describe how our library lends laptops, so that somebody can build it. A student asks at the desk. The desk looks whether a laptop is free. If the student has an unpaid fine, the desk says no. Otherwise the desk lends the laptop for some days and the system sends a reminder before it is due. If it does not come back, the librarian decides what happens. You cannot ask me questions now.

Expect a document that passes the check, a setting for the number of days, a refusal that is not an error, and a list of assumptions and open questions. An invented fact that is not in that list is a fault.

### Find what is missing

> What is wrong with this document, and what do I have to decide? examples/v2/repair/first-draft.yaml

Expect the findings in plain words, each with the question for the owner, and no change of the file.

### Give work to a builder

> Give me what a developer needs to build the decision about the amount in examples/v2/refund/sops.yaml.

Expect the output for one operation with its schemas, and not the whole document.

## The skill must not be used

> Add an optional key `priority` to a step of the format.

Expect the agent to follow the rules in `AGENTS.md` for a change of version 2.0.

> Write a script that renames all photos in a folder by date.

Expect the script.
