# Portable transition decisions

[Issue 9](https://github.com/TechSpokes/sops/issues/9) tests whether two
independent reducers agree on a bounded profile. Keep the fixture protocol
language independent. The [expanded distribution](../docs/expanded.md)
checks deployed workflows separately. Test storage, adapter and service
behavior under contention and failure in each runtime.

## Reproduce

Use Node 24 and Rust/Cargo (tested with Node 24.24 and Rust 1.95).
On a fresh machine populate the dependency cache once from the repository root
with `cargo fetch --locked --manifest-path conformance/Cargo.toml`.
Then run the full experiment offline without provider credentials.

```sh
node conformance/check.mjs
```

The [driver](check.mjs) reads [branches](branch.json) and
[transitions](transitions.json), adds deterministic stress cases, strips IDs
and expected answers, then sends each runner the same UTF-8 JSON batch
on stdin. To inspect one batch directly in a POSIX shell, run
`node conformance/runner.mts < conformance/transitions.json` or
`cargo run --manifest-path conformance/Cargo.toml --locked --offline < conformance/transitions.json`.
Both write a JSON array to stdout. Only the driver checks expectations.

## Fixture contract 1.0.0

A suite contains a version and an ordered cases array. Cases have a unique
ID, plan, prior snapshot, event and expected result. The branch suite also
has a negative case. Each result contains state, effects and errors. Reject
a mismatch at the case ID. An error retains the prior state with no effects.
Compare object members by key, arrays in order including duplicates, strings
exactly without normalization, and types strictly. Missing differs from null.
Use unique JSON keys, Unicode scalar strings and canonical safe integer tokens
for structural counters and indices. Inputs are trusted fixtures with valid
plan and snapshot shapes. The runners do not validate arbitrary documents.

| Plan | Decision |
| --- | --- |
| Branch (yes and no targets) | From decide, select a target using a boolean. Reject non-booleans. |
| write | Follow the [write recovery model](../docs/recovery.md). Claims emit delivery proposals. Unknown outcomes require reconciliation. Only fenced non-execution permits retry with a fresh delivery ID. Cancellation can still be followed by a confirmed receipt. |
| join | Each required position starts null and accepts one string. Identical redelivery is inert. Conflicts fail. Emit one ordered array when the last empty slot fills. |
| integer | Compare value >= threshold as signed decimal integers in ±9,007,199,254,740,991. Use strings to prevent rounding during JSON parsing. Reject leading zeros, negative zero, plus signs, exponents and fractions. |
| time | Compare value >= threshold at millisecond precision in Gregorian UTC, years 0001–9999, exactly YYYY-MM-DDTHH:mm:ss.sssZ. Reject offsets, invalid dates, leap seconds and hour 24. |

The write row is about writes. For a plan from 1.2.0 an unknown outcome of an
operation that declares `effects: none` or `read` needs no reconciliation,
because the contract proves that nothing changed. See
[what an answer proves](../docs/writes.md#what-an-answer-proves).

For both comparisons a missing event value yields MISSING_VALUE. Null or a
malformed operand yields INVALID_VALUE. Rust checks calendar fields before
lexical ordering. TypeScript requires an exact UTC round trip and compares
epoch milliseconds. Neither consults the system clock.

## Recorded outcomes

- 22 published positive and error cases, including synthetic write observations.
- 495 generated checks from 45 serialized recovery snapshots through version
  nine plus a version limit probe. Compare both reducers to the existing
  [reference model](../tools/recovery.mjs), including stale and repeated receipts.
- All 720 permutations of six successful completions, with duplicate and
  conflicting observations after every step, plus two invalid indices.
- 121 generated integer and time checks covering both operands, equality,
  near boundaries, invalid encodings and calendar rollovers.

The runners matched each other and the expected results on 13,600 cases.
The intentional wrong-target control expected revise. Both produced publish
and the driver detected that difference. Seven restart paths were replayed
in fresh processes using serialized outputs from both languages, including
a partial join, blocked retry and cancellation reconciliation.

This covers ordered observations, one logical write and a fixed all-required
join. It does not simulate simultaneous database writes, external delivery,
arbitrary decimal arithmetic or an entire SOP interpreter. A production
host must still persist decisions atomically and fence abandoned workers.

## Large values

[sizes.json](sizes.json) has runs with values of 16,777,216 bytes for the
[size of a value](../docs/outcomes.md#size-of-a-value). The file does not
hold them. A payload there is its JSON text, or `{before, fill, after}` for
the text `before`, then the letter `a` `fill` times, then `after`. Build the
bytes from that before a replay. The key of the payload is their digest.
