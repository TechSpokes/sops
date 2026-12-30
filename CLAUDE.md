# Working in this repository

SOPs is a specification for describing a business or a system in YAML or
JSON, so that it can be checked and built. This repository holds the JSON
Schemas, documentation, examples and offline reference tools. It contains no
production engine, storage or provider adapter.

## Set up and check

Use Node.js 24. The version is not pinned in a file, so check `node -v`.
Run everything from the repository root.

```sh
npm ci --ignore-scripts
npm test
node tools/render-review.mjs --check
```

Run one test file with `node --test test/plan.test.mjs`.

The transition parity check also needs stable Rust. Fetch once, then it
runs offline.

```sh
cargo fetch --locked --manifest-path conformance/Cargo.toml
node conformance/check.mjs
```

There is no linter and no build step. All checks use synthetic data. They
need no credentials, private registry or running service.

## Versions

Version 2.0 is the current version. It describes a whole system: units,
procedures, steps and operations. It is complete and not released: building an
engine may still correct it. Everything of version 2.0 is under a `v2` folder
or has `2.0.0` in its name.

Versions 1.0, 1.1 and 1.2 are the earlier versions. They describe one
workflow and compile it to a plan. They are released and frozen. The two
formats share nothing but the repository.

## Where things are

| Path | Content |
| --- | --- |
| `docs/v2/` | The text of version 2.0. Start at `docs/v2/README.md` |
| `schemas/unit`, `schemas/context`, `schemas/log` | The schemas of version 2.0 |
| `tools/v2/` | Its reference tools: `check.mjs`, `describe.mjs`, `files.mjs`, `run.mjs`, `views.mjs`, `bpmn.mjs` |
| `examples/v2/` | Five complete systems, each with schemas, stand-in implementations and `expected.json` |
| `conformance/v2/` | One small document for each finding of the check, and fixed runs of the examples, with what each must produce |
| `schemas/<name>/<version>.schema.json` | Published formats, one file per version |
| `docs/` | The text of versions 1. Start at `docs/README.md` |
| `contracts/` | Published standard contracts |
| `examples/` | Workflows, compiled plans, histories and locks of versions 1 |
| `tools/` | Reference reader, compiler, replay, views and distribution builders |
| `conformance/` | Portable vectors, the Rust and TypeScript runners, distribution pins |
| `releases/` | Frozen sources of the published distributions |
| `test/` | `node:test` suites. Those of version 2.0 are `test/v2-*.test.mjs` |

For versions 1, `tools/workflow.mjs` reads and validates a source document.
`tools/plan.mjs` compiles it. `tools/advanced.mjs` replays a plan of any
version. `tools/check.mjs` reports weak spots. `tools/test-workflow.mjs` runs
the scripts in `examples/scripts`. `tools/support-example.mjs`,
`tools/orders-example.mjs`, `tools/migration-example.mjs` and
`tools/checking-example.mjs` write the 1.2 vectors.

## Do not break

- **Released versions are frozen.** Do not change the behavior of 1.0 or 1.1
  workflows, plans or histories. New grammar gets a new version and a new
  schema file. Published schemas, examples and vectors stay byte for byte.
- **`releases/` is an immutable snapshot.** The distribution builders read it,
  so pages and tools in the live tree can evolve. Never edit a file there and
  never update `conformance/expanded.lock.json` to make a test pass. If
  `test/expanded.test.mjs` fails, a live tool now treats a 1.0 or 1.1
  package differently. Fix the tool.
- **The `docs/*-views.md` pages are generated.** Edit
  `tools/example-graphs.mjs` or `tools/views.mjs`, then run
  `node tools/render-review.mjs` without `--check`.
- **Tools stay offline.** No network access, clock or random source in the
  reader, compiler or replay. The same input must give the same bytes.
- **Errors carry a stable upper-case code**, such as `STALE_SNAPSHOT`, followed
  by detail. Tests and consumers match on the code.

## Version 2.0

- **Change the format only for a reason found while using it.** A correction
  changes the page, the schema, the cases or runs and the tools together.
- **The pages in `docs/v2` define the format.** The cases and the examples
  with their expected results are the authority for a program that reads it.
- **The definition pages use neutral examples**, with `org.example` ids. The
  coffee shop appears in `docs/v2/examples.md` and under `examples/v2` only.
  Where a page shows what a tool prints, it is printed for the office of
  `conformance/v2/cases/valid.yaml`, for the refund example, or in
  `docs/v2/describe.md` for the bicycle repair.
- **A finding has a stable code.** Each has a row in `docs/v2/check.md` and a
  case in `conformance/v2/cases`. `test/v2-check.test.mjs` fails when a code
  has no case.
- **The cases and the runs are fixed sets.** Add one by hand when a finding or
  a sentence about running needs it. Do not generate them. A run is
  `conformance/v2/runs/<name>.yaml`, and `test/v2-runs.test.mjs` replays it.
- **A sentence about behavior goes into a page after a test runs it.** Run
  one suite with `node --test test/v2-run.test.mjs`.
- **A rule belongs to a schema or to a named finding.** Do not add a check
  that refuses what a schema accepts.
- **The pictures beside the examples are generated.** Do not edit
  `examples/v2/*/views.md` or `examples/v2/*/*.bpmn`. Edit
  `tools/v2/views.mjs` or `tools/v2/bpmn.mjs`, then run
  `node tools/v2/render-views.mjs`. `test/v2-views.test.mjs` fails when one
  is stale.

## Conventions

- ES modules with two-space indentation and no semicolons. The only
  dependencies are `ajv`, `ajv-formats` and `yaml`. Ask before adding another.
- Keep line endings LF. Digests are computed over LF bytes.
- Use one branch and one pull request per issue, named after the roadmap item,
  for example `s11/short-name`. Do not commit to `main`.
- Use synthetic data and `example.org` identifiers in examples and tests.
- This repository is public. Leave private projects, customers and
  credentials out of commits, issues and pull requests.
