# Offline conformance distribution 1.1.0

This suite adds deployment, provider and history checks to the
[1.0.0 distribution](distribution.md). Keep the 1.0.0 builder, verifier
and 28 original members available to existing consumers. The distribution
version is independent of the schema versions it contains.

## Build and verify

Use Node 24 and a clean, reviewed checkout. Only the builder needs npm.
Record the source revision. Run these commands from the repository root.

```sh
npm ci --ignore-scripts
npm test
node tools/distribution-1.1.mjs build ../first
node tools/distribution-1.1.mjs build ../second
node tools/distribution-1.1.mjs verify ../first TRUSTED_DIGEST
node tools/distribution-1.1.mjs verify ../second TRUSTED_DIGEST
```

Replace TRUSTED_DIGEST with the lowercase SHA-256 of the exact manifest bytes
from an independently trusted source. Both builds must print that digest.
The reviewed source tree carries the detached pin in
`conformance/expanded.lock.json`. Obtain that file and the verifier through a
trusted channel. Never take the pin or the verifier from the candidate.
Version any future change to a released file set separately.

The builder copies the fixed sources from the frozen `releases/1.1.0` snapshot
as UTF-8 with LF endings. It includes
the pinned CommonJS runtime subset and licenses from the npm lock. A separate
digest checks the selected dependency paths and bytes. Generated package
members and history payload strings preserve their exact bytes. No machine
paths or timestamps enter the manifest. Each member name uses forward slashes.
Hash every file except `manifest.json` and compare the complete inventory.
Reject missing, additional and changed entries, links and empty directories.

## Run offline

Extract into an isolated directory and keep it immutable through verification
and execution. Use an empty environment and a trusted Node executable. After
verification, change to the extracted root. No installation, repository,
credentials, provider or network service is needed.

```sh
node --permission --allow-fs-read=. tools/consume.mjs
node --permission --allow-fs-read=. tools/consume-expanded.mjs
```

The first command runs the original replay checks. The second emits a JSON
report with the format, passing case IDs and mismatches. Require exit zero
and an empty mismatch list. A setup or admission exception also fails the run.
The reference consumer checks 120 cases. It compares proposed work as data.
It never dispatches a historical claim.

## Tested compatibility matrix

| Package | Workflow and plan | Required profiles at 1.0.0 | Fixture version | Result |
| --- | --- | --- | --- | --- |
| coffee-shop | 1.0.0 | core | 1 | Admit six slots |
| repeated-review | 1.0.0 | collections, core | 1 | Admit two slots |
| advanced | 1.1.0 | collections, core, durability, human, messaging | 1 | Admit reviewer |
| alternate | 1.1.0 | Same as advanced | 2 | Same plan and slot, distinct deployment |

Each 1.1 engine advertises `org.sops.workflow` at exactly `1.1.0`.
Packages, bindings, profiles, histories, checkpoints and signals retain
their 1.0.0 formats. The alternate deployment cannot resume an advanced run.
The suite also checks all nine cases in `examples/profiles/matrix.json`.
These results cover the supplied synthetic contracts. They make no claim
about a live provider's behavior or a database's crash safety.

## Implement a consumer

Use `conformance/expanded.json` as the language-independent index. Verify
the distribution first. Treat each fixture as an independent execution.

1. Load `packages/NAME/package.json` and its members. Use the deployment pin
   in the index and `engines/NAME.json`. Compile the locked source. Compare
   the complete bundle with `examples/plans/PLAN.json`, including source map
   and revision. PLAN defaults to NAME. Compare the sorted profiles and slots.
2. Build an independent registry from `examples/plans/catalog.json` for
   `org.example.fixture`. The implementation bytes are UTF-8 `fixture-1`
   or `fixture-2` according to providerVersion, defaulting to 1. The accepted
   configuration is exactly the two bytes `{}`. Grant no credential access.
   Require exact operation guarantees and a single compatible selection.
3. For each diagnostic, replace only the first matching text in the advanced
   YAML. Compare the code, JSON pointer and one-based line and column.
4. Replay `examples/history.json` from the independent recovery admission.
   Index zero is the empty prefix. Compare checkpoint phases in first-claim
   order at each head. A timeout leaves the claim uncertain. Only a fence
   makes a retry eligible. An identical receipt changes nothing.
5. For each entry in `conformance/deployed.json`, take execution and input
   pins from the index, revision from the advanced plan and deployment from
   the admitted package. Decode each payload string as UTF-8 bytes and verify
   its hash before parsing. Compare with `conformance/advanced.json` after
   accounting for the new synthetic deployment. Compare all 38 prefixes.
   A pair of lists means pending and gives ready then outstanding occurrences
   in order. A scalar uses its step name. Append a slash and zero-based ordinal
   for indexed work. Other entries are status strings. Compare the full final
   outcome, including any error payload. A computed result can precede its
   terminal journal entry.
6. Apply each rejection in isolation to the original fixture. Compare the
   complete diagnostic in `rejections`. The reference mutations are in
   `tools/consume-expanded.mjs`. They cover same-plan deployment substitution,
   package edits, capability removal, provider drift, duplicate or missing
   bindings, stale and conflicting receipts, truncation, changed payloads
   and invalid occurrences and terminal results.

## Report results

Report the implementation and version, trusted manifest digest, platform,
supported profiles, fixture, case ID and prefix length where applicable.
For a mismatch include the expected and observed diagnostic or decision,
the source pointer or occurrence and a minimal synthetic reproduction.
List unsupported cases separately with the missing capability. Never count
an unsupported case as passing. Exclude credentials, private payloads and
local paths. Keep the original locks and vectors unchanged.
