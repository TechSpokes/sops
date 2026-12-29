import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readWorkflow } from '../tools/workflow.mjs'

const page = readFileSync(new URL('../docs/rules.md', import.meta.url), 'utf8').replaceAll('\r\n','\n')
const blocks = text => [...text.matchAll(/^```yaml\n(.*?)^```$/gms)].map(match => match[1])
const [intro, ...sections] = page.split(/^## /m)
const [header, ...extra] = blocks(intro)
const rules = sections.filter(section => /^\d/.test(section))
const title = section => section.slice(0, section.indexOf('\n'))
const examples = number => blocks(rules[number - 1]).map(block => header + block)

test('the page has one header and examples for each of the five rules', () => {
  assert.deepEqual(extra, [])
  assert.deepEqual(rules.map(section => section[0]), ['1','2','3','4','5'])
  for (const section of rules) assert.ok(blocks(section).length, title(section))
  // Every fenced block is the header or one of the examples read below.
  assert.equal(page.match(/^\s*(```|~~~)/gm).length, 2 * (1 + rules.flatMap(blocks).length))
})

for (const section of rules) {
  test('read the examples for rule ' + title(section), () => {
    for (const block of blocks(section)) readWorkflow(header + block, 'docs/rules.md')
  })
}

test('the index of versions 1 states the same five rules', () => {
  const readme = readFileSync(new URL('../docs/README.md', import.meta.url), 'utf8').replaceAll('\r\n','\n')
  const section = readme.split(/^## /m).find(text => title(text) === 'Design rules')
  const stated = [...section.matchAll(/^(\d)\. \*\*(.+?)\.\*\*/gm)].map(([, number, rule]) => number + '. ' + rule)
  assert.deepEqual(stated, rules.map(title))
})

for (const [form, rule, before, after, code] of [
  ['an operator in a decision', 1, '{ from: /input/express }', '/input/amount > 100', 'INVALID_WORKFLOW'],
  ['a comparison in a binding', 1, '{ from: /input/express }', '{ from: /input/amount, over: 100 }', 'INVALID_WORKFLOW'],
  ['an edge back to an earlier step', 4, 'success: done\n    error: unavailable', 'success: done\n    error: stock', 'CYCLE_UNSUPPORTED'],
  ['a target read from input', 1, 'then: courier', 'then: { from: /input/next }', 'INVALID_WORKFLOW'],
  ['a table of targets', 1, 'then: courier', 'then: { a: courier, b: post }', 'INVALID_WORKFLOW'],
  ['a route target read from input', 1, 'north: courier', 'north: { from: /input/next }', 'INVALID_WORKFLOW'],
  ['an output missing on one path', 4, '/input/customer', '/steps/reserve/output', 'OUTPUT_UNAVAILABLE']
]) test('reject ' + form, () => {
  const source = examples(rule).find(text => text.includes(before))
  const changed = source.replace(before, after)
  assert.notEqual(changed, source)
  assert.throws(() => readWorkflow(changed), { code })
})
