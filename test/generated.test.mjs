import test from 'node:test'
import assert from 'node:assert/strict'
import { answer, cases, compile, examine, generate, mix } from '../tools/generate-workflows.mjs'

const COUNT = 700
const ORDERS = 6
// Known defect of the 1.1 join semantics, which are frozen. Fixed in 1.2.
const ORDER_DEPENDENT = ['q1.482', 'q1.665']

const generated = cases(COUNT)
let results

test('every generated workflow compiles or is rejected with a code', () => {
  const outcomes = generated.map(compile)
  const forms = { call: 0, map: 0, parallel: 0, loop: 0, decide: 0, aggregate: 0 }
  outcomes.forEach(({ bundle }) => {
    for (const node of bundle?.plan.nodes ?? []) for (const form of Object.keys(forms)) {
      if (form === 'call' ? node.slot && !node.map && !node.loop : node[form]) forms[form]++
    }
  })
  // Guard against a generator that stops exercising a form or a rejection.
  for (const [form, count] of Object.entries(forms)) assert.ok(count > 50, form + ' ' + count)
  const codes = new Set(outcomes.map(o => o.code))
  for (const code of ['OUTPUT_UNAVAILABLE', 'UNREACHABLE', 'INVALID_READ']) assert.ok(codes.has(code), code)
})

test('every accepted workflow ends under every sampled order', () => {
  results = generated.map(item => examine(item, ORDERS))
})

test('the same answers give the same result under every sampled order', {
  todo: 'frozen 1.1 semantics, ' + ORDER_DEPENDENT.length + ' known cases'
}, () => assert.deepEqual(dependent(), []))

test('the known order-dependent cases have not changed', () => {
  assert.deepEqual(dependent(), ORDER_DEPENDENT)
})

function dependent() {
  return results.filter(r => r.terminals?.length > 1).map(r => r.seed)
}

test('cases and answers are reproducible from the seed alone', () => {
  assert.deepEqual(generate('q1.482'), generated[482])
  // Published reference values for other implementations.
  assert.equal(mix(''), 372931385)
  assert.equal(mix('é'), 433517282)
  const reply = itemPath => answer('q1.0', { step: 's0', itemPath })
  assert.deepEqual(reply([]), { value: {}, failure: { code: 'F1', classification: 'permanent' } })
  assert.deepEqual(reply([0]), { value: { n: 6 }, failure: { code: 'unresolved', classification: 'declared' } })
  assert.deepEqual(reply([3]), { value: { ok: true, n: 4, list: [{ ok: true }, { ok: false }] } })
})
