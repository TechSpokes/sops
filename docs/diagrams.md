# Definition views

See the [coffee shop](coffee-views.md), [repeated review](review-views.md)
and [advanced workflow](advanced-views.md).
Match owner and action in a diagram to the step table. Follow its source link
in the same revision. The generator locates the actual key with the YAML
parser for both YAML and JSON. This works without Mermaid click handlers.

## Projection contract

Use the acyclic graph accepted by the binding analyzer. Each step adds
an actor and display label, each exit adds a label, and a step may declare
a port and a map join. Keep step keys stable across edits to display text.
Prefix step keys with `s_` and port keys with `p_`. Reserve `input` for
workflow input. Sort declarations and edge lines lexically by UTF-16 code
units, preserving duplicate edges. Encode syntax-bearing label characters
as visible Unicode code points. Only trusted fixture paths supply links.

- Control includes every step and labeled exit, including errors.
  A map occupies one node showing 0..N items and its join policy.
- Lineage includes each validated graph read and its consumer, including
  both possible choices and projection sources and captures. Local item
  reads remain inside the collapsed body. Field labels are display hints.
- Required ports connect each caller to its declared capability. Shared
  ports have one node and retain each incoming call.

These views describe possibilities. Keep run events, attempts, item indices
and observed branches in a separate trace keyed by definition revision
and step ID. Never infer actual execution order from diagram layout.

The coffee adapter covers the draft example's single-use call tree only.
It derives IDs from actor and step keys, expands internal calls and returns,
and treats a called actor as a required capability. It interprets `$` as
the whole context and preserves the payment failure path. Reusing an expanded
step fails because its return destination would be ambiguous.

## Verification

Run `node tools/render-review.mjs --check` to compare all three pages
without writing. To regenerate them, omit `--check`. The
[fixture adapters](../tools/example-graphs.mjs) read the original
[coffee draft](../examples/coffee-shop.sops), the
[review graph](../examples/graphs/review.json) and the
[1.1 workflow](../examples/workflows/advanced.yaml). The 1.0 workflow
files have separate compiled examples. Run `npm test` to check snapshots,
topology, escaping and source lines. The 1,000-way
fan-out test checks generation only. Renderer size limits vary.

For an optional local visual check, install the following outside the checkout
and supply a Chromium executable. Append `--svg-text` to test SVG text instead
of HTML labels. Inspect the screenshot for layout and contrast. SVG text
may show edge lines behind labels depending on the renderer.

```sh
npm install --prefix ../renderer --ignore-scripts mermaid@11.17.2 playwright-core@1.66.1
node tools/check-render.mjs ../renderer /path/to/chromium ../renderer/views.png
```
