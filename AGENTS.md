# Agent Instructions for sops – Specification of SOPs

## Summary

This repository holds the SOPs specification: pages, JSON Schemas, examples and offline reference tools. It contains no production engine, storage or provider adapter. Version 2.0 is current and may still be corrected. Versions 1.0, 1.1 and 1.2 are released and frozen. To describe a system with the format, follow `skills/sops-describe/SKILL.md` instead of the rules below. Read the full file before changing this repository; for reading or questions, this summary is enough.

## Must-follow rules

These hold for every change of this repository. They do not apply to a document that describes a system of your own.

- Do not commit to `main`. Use one branch and one pull request for each issue, named like `s11/short-name`.
- This repository is public. Leave out private projects, customers and credentials, also in issues and commits.
- Use synthetic data and `example.org` identifiers in examples and tests.
- Ask before adding a dependency. The only ones are `ajv`, `ajv-formats` and `yaml`.
- Write ES modules with two-space indentation, no semicolons and LF line endings. Digests are computed over LF bytes.
- Keep the tools offline: no network, clock or random source. The same input must give the same bytes.
- Start every error with a stable upper-case code, such as `STALE_SNAPSHOT`. Tests and consumers match on it.

### Versions 1.0, 1.1 and 1.2

- Do not change the behavior of their workflows, plans or histories.
- Keep published schemas, examples and vectors byte for byte.
- Never edit a file in `releases/`. The distribution builders read it as a snapshot.
- Never update `conformance/expanded.lock.json` to make a test pass. Fix the tool that treats an old package differently.

### Version 2.0

- Change the format only for a reason found while using it.
- Change the page, the schema, the cases or runs, and the tools together.
- Do not add a check that refuses what a schema accepts. A rule belongs to a schema or to a named finding.
- Give each finding a stable code, a row in `docs/v2/check.md` and a case in `conformance/v2/cases`.
- Add cases and runs by hand, when a finding or a sentence about running needs one. Do not generate them.
- Put a sentence about behavior into a page only after a test runs it.

### Skills

- Change a skill in `skills/`. The files in `.claude/skills` and `.agents/skills` only lead to it.
- Keep the frontmatter of the three files the same. `test/v2-skill.test.mjs` compares them.
- Update the skill when a tool, a finding or a key it names changes.

### Generated files

- Do not edit `examples/v2/*/views.md` or `examples/v2/*/*.bpmn`. Run `node tools/v2/render-views.mjs`.
- Do not edit `docs/*-views.md`. Run `node tools/render-review.mjs`.

## Must-read documents

Read those that belong to your change.

- `docs/v2/README.md` – what version 2.0 is, which thing to write when, and which text wins
- `docs/v2/tools.md` – what each reference tool is for
- `conformance/v2/README.md` – how cases and runs are written, before you add one
- `skills/sops-describe/SKILL.md` – how the format is used, before you change what a user meets
- `docs/README.md` – the index of versions 1, before you touch anything of them

## Agent guidelines

### Set up and check

Use Node.js 24; no file pins it, so check `node -v`. Run everything from the root: `npm ci --ignore-scripts`, then `npm test` and `node tools/render-review.mjs --check`. Run one test file with `node --test test/v2-run.test.mjs`.

The transition parity check of versions 1 also needs stable Rust. Run `cargo fetch --locked --manifest-path conformance/Cargo.toml` once, then `node conformance/check.mjs`.

There is no linter and no build step. The checks need no credentials and no running service.

### Writing pages

Say first what a thing is for, when to use it, and when another thing fits better. Write short paragraphs in plain words, use headings instead of bold text, and do not nest lists.

Use a neutral example with `org.example` ids on the pages that define the format. The coffee shop appears only in `docs/v2/examples.md` and `examples/v2`. Print what a tool shows for `conformance/v2/cases/valid.yaml`, for the refund example, or in `docs/v2/describe.md` for the bicycle repair.

## Context

### Where version 2.0 is

Everything of version 2.0 is in a `v2` folder or has `2.0.0` in its name. The pages are in `docs/v2`, the schemas in `schemas/unit`, `schemas/context` and `schemas/log`, the tools in `tools/v2`, five complete systems in `examples/v2`, and the fixed cases and runs in `conformance/v2`. Its tests are `test/v2-*.test.mjs`. `skills/sops-describe` tells an agent how to describe a system with the format, and `test/skill-prompts.md` holds the prompts to try it with.

### Where versions 1 are

They describe one workflow and compile it to a plan. The two formats share nothing but the repository. `tools/workflow.mjs` reads a document, `tools/plan.mjs` compiles it, `tools/advanced.mjs` replays a plan, and `tools/check.mjs` reports weak spots. `tools/test-workflow.mjs` runs the scripts in `examples/scripts`.

The 1.2 vectors are written by `tools/support-example.mjs`, `tools/orders-example.mjs`, `tools/migration-example.mjs` and `tools/checking-example.mjs`. Their diagrams come from `tools/example-graphs.mjs` and `tools/views.mjs`. `contracts/` holds published contracts, and `conformance/` the vectors, the Rust and TypeScript runners and the distribution pins.
