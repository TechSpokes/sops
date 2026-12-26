import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { views } from '../tools/views.mjs'

const graph = JSON.parse(readFileSync(new URL('../examples/graphs/review.json', import.meta.url)))

test('tracked Markdown matches regenerated views across reordered declarations', () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('../tools/render-review.mjs', import.meta.url)), '--check'])
  const steps = Object.fromEntries(Object.entries(graph.steps).reverse())
  assert.deepEqual(views({ ...graph, steps }), views(graph))
})

test('views separate alternate paths, actual reads and required providers', () => {
  const { control, lineage, ports } = views(graph)
  assert.match(control, /s_review -->\|"error"\| s_unresolved/)
  assert.match(control, /0\.\.N, requireAll/)
  assert.doesNotMatch(lineage, /unresolved/)
  assert.match(lineage, /input -->\|"title"\| s_assemble/)
  assert.match(lineage, /s_review -->\|"output"\| s_assemble/)
  assert.match(ports, /s_review -->\|"requires"\| p_reviewer/)
  assert.doesNotMatch(ports, /unresolved|Workflow input/)
})

test('labels cannot introduce new syntax lines or edges', () => {
  const copy = structuredClone(graph)
  copy.steps.review.label = '"]\nclick a\nA --> B\n```'
  copy.steps.review.exits[0].label = '|"]<script>'
  const { control } = views(copy)
  assert.equal(control.split('\n').length, 6)
  assert.equal(control.match(/-->/g).length, 2)
  assert.doesNotMatch(control, /<script>|```/)
})

test('illegal reads cannot be rendered as valid dependencies', () => {
  const copy = structuredClone(graph)
  copy.steps.unresolved.binding = { from: '/steps/review/output' }
  assert.throws(() => views(copy), /OUTPUT_UNAVAILABLE/)
})
