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
const example = number => header + blocks(rules[number - 1])[0]

test('the page has one header and one example for each of the five rules', () => {
  assert.deepEqual(extra, [])
  assert.deepEqual(rules.map(section => section[0]), ['1','2','3','4','5'])
  for (const section of rules) assert.equal(blocks(section).length, 1, title(section))
  // Every fenced block is one of the examples read below.
  assert.equal(page.match(/^\s*(```|~~~)/gm).length, 2 * (1 + rules.length))
})

for (const [index, section] of rules.entries()) {
  test('read the example for rule ' + title(section), () => {
    const doc = readWorkflow(example(index + 1), 'docs/rules.md')
    assert.equal(doc.schemaVersion, '1.1.0')
  })
}

test('README states the same five rules', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replaceAll('\r\n','\n')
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
  ['an output missing on one path', 4, '/input/customer', '/steps/reserve/output', 'OUTPUT_UNAVAILABLE']
]) test('reject ' + form, () => {
  const source = example(rule)
  const changed = source.replace(before, after)
  assert.notEqual(changed, source)
  assert.throws(() => readWorkflow(changed), { code })
})
