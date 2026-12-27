# Generated workflows

Hand-written vectors cover known cases. The [generator](../tools/generate-workflows.mjs)
looks for unknown ones. It builds random 1.1 and 1.2 workflows from a seed and runs
each accepted one under several completion orders. The [test](../test/generated.test.mjs)
is part of `npm test` and checks three properties.

1. The compiler returns a plan or a diagnostic with a code. It never crashes.
2. Every accepted workflow ends under every sampled order.
3. The same answers give the same result under every sampled order.

Property 3 does not hold for every 1.1 workflow. When several members of a
map or parallel step fail, the order of their receipts can decide the result.
The test records the known cases as an expected failure. The behavior of 1.1
stays as it is.

Property 3 holds for 1.2. The order can still decide which members after a
failed one had started, so the answers themselves can differ. Two orders
that issued the same calls always end the same way. The final result can
only differ if the workflow returns the [progress of a failed
join](outcomes.md#progress-of-a-failed-loop-or-join).

## Run more cases

```sh
node tools/generate-workflows.mjs --count 900 --orders 6 --seed 2
node tools/generate-workflows.mjs --count 900 --orders 6 --seed 2 --grammar 1.2.0
```

The command prints how many workflows were accepted and how many depend on
order. Order 0 settles the oldest open call first and order 1 the newest.
Further orders are random. Every case has its own seed, so
`generate('q2.17')` rebuilds case 17 of seed 2 without the others. Seeds of
1.2 cases start with `r`, as in `generate('r2.17', '1.2.0')`.

## Compare another implementation

`--emit cases.jsonl` writes one JSON object per line.

| Field | Content |
| --- | --- |
| `text` | The workflow document as a JSON string. Compile these exact bytes |
| `input` | The admitted workflow input |
| `seed` | The case seed, used to compute answers |

Compile with the catalog, lock and payloads in `examples/plans`. Some cases
are invalid on purpose. `--results results.jsonl` writes the reference result
for each case in the same order.

| Field | Content |
| --- | --- |
| `seed` | The case seed |
| `code` | The diagnostic code of a rejected case. The next fields are then absent |
| `revision` | The plan revision |
| `terminals` | The distinct final results as JSON text of `[status, value]`, sorted |
| `issued` | The distinct sets of issued calls, sorted |
| `consistent` | True when every two orders with the same issued calls ended the same way |

Both implementations must accept the same cases and compute the same
revisions. Compare a final result only when `terminals` has one entry.

## Answers

An answer depends only on the case seed, the step ID and the item path.
Join them as `seed|step|path`, with path members separated by commas and an
empty path as an empty string. Hash the UTF-8 bytes with 32-bit FNV-1a, then
apply `h ^= h >>> 16`, `h *= 0x45d9f3b` and `h ^= h >>> 16`, all unsigned
and modulo 2³². Let `n` be `(h >>> 9) % 7`.

| `h % 100` | Settlement |
| --- | --- |
| 0 to 69 | Success with `{"ok":B,"n":n,"list":[{"ok":true},{"ok":false}]}`, where B is true when `(h >>> 8) % 2` is 0 |
| 70 to 89 | Declared error `unresolved` with `{"n":n}` |
| 90 to 99 | Permanent provider fault with code `F` followed by `n`, and `{}` |

Check a port of the hash against these values.

| Text | Hash |
| --- | --- |
| empty | 372931385 |
| `é` | 433517282 |
| `q1.0\|s0\|` | 99854596 |
| `q1.0\|s0\|3` | 1552913659 |
