import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readWorkflow } from '../tools/workflow.mjs'
import { readBinding } from '../tools/bindings.mjs'

const read = file => readFileSync(new URL('../examples/workflows/' + file, import.meta.url), 'utf8')
for (const name of ['coffee-shop','repeated-review']) {
  test(name + ' agrees across YAML, strict JSON and reversed declarations', () => {
    const json = read(name + '.json')
    const doc = readWorkflow(read(name + '.yaml'))
    assert.deepEqual(doc, JSON.parse(json))
    assert.deepEqual(readWorkflow(json), doc)
    doc.steps = Object.fromEntries(Object.entries(doc.steps).reverse())
    assert.deepEqual(readWorkflow(JSON.stringify(doc)), doc)
  })
}

test('coffee delegates both tickets, preserves the receipt and stops on payment failure', () => {
  const { start, steps } = readWorkflow(read('coffee-shop.yaml'))
  const calls = []
  for (let s = steps[start]; s.call; s = steps[s.success]) {
    calls.push(s.actor + '.' + s.call)
    assert.equal(steps[s.error].fail, s.call === 'payment' ? 'declined' : 'unavailable')
  }
  assert.deepEqual(calls, ['cashier.payment','cashier.register','register.receipt','register.ticket',
    'cashier.barista','barista.ticket','barista.server'])
  assert.equal(steps.complete.return.from, '/steps/recordOrder/output')
})

const review = read('repeated-review.yaml')
test('reject legacy YAML scalar resolution and duplicate JSON keys', () => {
  assert.throws(() => readWorkflow('%YAML 1.1\n---\n' + review), /UNSUPPORTED_YAML/)
  assert.throws(() => readWorkflow('{"start":"one","start":"two"}'), /DUPLICATE_KEY/)
})
test('review bindings retain input order and empty collections', () => {
  const { steps } = readWorkflow(review)
  for (const n of [0,1,1000]) {
    const input = { title: 'Review', requirements: Array.from({ length:n }, (_, i) => i) }
    const items = readBinding(steps.review.input, { input })
    const output = items.map(i => 'finding' + i)
    assert.deepEqual(readBinding(steps.assemble.input, { input, steps:{ review:{ output } } }),
      { findings: output, title: input.title })
  }
})

for (const [before, after, code] of [
  ['maxConcurrency: 4','maxConcurrency: 0','INVALID_WORKFLOW'],
  ['maxConcurrency: 4','maxConcurrency: 9007199254740992','INVALID_NUMBER'],
  ['maxConcurrency: 4','maxConcurrency: 4.0000000000000001','INVALID_NUMBER'],
  ['requireAll','bestEffort','INVALID_WORKFLOW'],
  ['call: reviewer','call: constructor','UNKNOWN_SLOT'],
  ['success: assemble','success: missing','UNKNOWN_TARGET'],
  ['success: assemble','success: review','UNREACHABLE'],
  ['error: unresolved','error: assemble','OUTPUT_UNAVAILABLE'],
  ['/steps/review/output','/item/secret','INVALID_READ'],
  ['success: complete','success: complete\n    extra: true','INVALID_WORKFLOW'],
  ['start: review','start: &x review','UNSUPPORTED_YAML'],
  ['start: review','start: review\n"start": review','DUPLICATE_KEY']
]) test('diagnose ' + after, () => {
  assert.throws(() => readWorkflow(review.replace(before, after), 'review.yaml'),
    e => e.code === code && e.file === 'review.yaml' && e.line > 0 && e.col > 0)
})

test('diagnostic points at authored nested read on a failed path', () => {
  const source = review.replace('error: unresolved','error: assemble')
  assert.throws(() => readWorkflow(source), e =>
    e.pointer === '/steps/assemble/input/object/findings/from' &&
    source.split('\n')[e.line-1].slice(e.col-1).startsWith('/steps/review/output'))
})

test('reject deep bindings before recursive schema validation', () => {
  let binding = { value: true }
  for (let i=0; i<80; i++) binding = { array: [binding] }
  const doc = JSON.parse(read('coffee-shop.json'))
  doc.steps.complete.return = binding
  assert.throws(() => readWorkflow(JSON.stringify(doc)), /DOCUMENT_DEPTH/)
})
