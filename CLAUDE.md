# Working in this repository

SOPs is a draft specification for portable workflows written in YAML or
JSON. This repository holds the JSON Schemas, documentation, examples and
offline reference tools. It contains no production engine, storage or
provider adapter.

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

## Where things are

| Path | Content |
| --- | --- |
| `schemas/<name>/<version>.schema.json` | Published formats, one file per version |
| `docs/` | Specification text. Start at `docs/README.md` |
| `examples/` | Workflows, compiled plans, histories and locks |
| `tools/` | Reference reader, compiler, replay, views and distribution builders |
| `conformance/` | Portable vectors, the Rust and TypeScript runners, distribution pins |
| `test/` | `node:test` suites |

`tools/workflow.mjs` reads and validates a source document. `tools/plan.mjs`
compiles it. `tools/advanced.mjs` replays 1.1 plans.

## Do not break

- **Released versions are frozen.** Do not change the behavior of 1.0 or 1.1
  workflows, plans or histories. New grammar gets a new version and a new
  schema file.
- **Distribution members are pinned by digest.** The lists are `files` in
  `tools/distribution.mjs` and `source` in `tools/distribution-1.1.mjs`.
  They include several pages in `docs/`, most schemas, many files in
  `tools/` and `package-lock.json`. Changing one byte of a member fails
  `test/expanded.test.mjs`. Check the lists before editing. Never update
  `conformance/expanded.lock.json` to make that test pass. A changed file
  set needs a new distribution version.
- **The three `docs/*-views.md` pages are generated.** Edit
  `tools/example-graphs.mjs` or `tools/views.mjs`, then run
  `node tools/render-review.mjs` without `--check`.
- **Tools stay offline.** No network access, clock or random source in the
  reader, compiler or replay. The same input must give the same bytes.
- **Errors carry a stable upper-case code**, such as `STALE_SNAPSHOT`, followed
  by detail. Tests and consumers match on the code.

## Conventions

- ES modules with two-space indentation and no semicolons. The only
  dependencies are `ajv` and `yaml`. Ask before adding another.
- Keep line endings LF. Digests are computed over LF bytes.
- Use one branch and one pull request per issue, named after the roadmap item,
  for example `s11/short-name`. Do not commit to `main`.
- Use synthetic data and `example.org` identifiers in examples and tests.
- This repository is public. Leave private projects, customers and
  credentials out of commits, issues and pull requests.
