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
| `contracts/` | Published standard contracts |
| `examples/` | Workflows, compiled plans, histories and locks |
| `tools/` | Reference reader, compiler, replay, views and distribution builders |
| `conformance/` | Portable vectors, the Rust and TypeScript runners, distribution pins |
| `releases/` | Frozen sources of the published distributions |
| `test/` | `node:test` suites |

`tools/workflow.mjs` reads and validates a source document. `tools/plan.mjs`
compiles it. `tools/advanced.mjs` replays a plan of any version. `tools/check.mjs`
reports weak spots. `tools/test-workflow.mjs` runs the scripts in
`examples/scripts`. `tools/support-example.mjs`,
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

## Conventions

- ES modules with two-space indentation and no semicolons. The only
  dependencies are `ajv` and `yaml`. Ask before adding another.
- Keep line endings LF. Digests are computed over LF bytes.
- Use one branch and one pull request per issue, named after the roadmap item,
  for example `s11/short-name`. Do not commit to `main`.
- Use synthetic data and `example.org` identifiers in examples and tests.
- This repository is public. Leave private projects, customers and
  credentials out of commits, issues and pull requests.
