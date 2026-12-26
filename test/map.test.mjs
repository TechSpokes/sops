import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compose } from '../tools/compose.mjs'
import { createMap } from '../tools/map.mjs'

const read = file => readFileSync(new URL('../examples/ports/' + file, import.meta.url))
const plan = compose(JSON.parse(read('contracts.json')), JSON.parse(read('orders.json')), {
  lock: JSON.parse(read('lock.json')),
  sources: new Map([['https://schemas.example.org/payloads/1', read('payloads.json')]])
})
const model = plan.bind('classification', 'model')
const scope = ['run', 'predict']
const items = ['a', 'b', 'c'].map(text => ({ text }))
const success = task => ({ ...task, outcome: { kind: 'success', value: { label: task.item.text } } })
const error = { kind: 'error', code: 'unavailable', value: { message: 'busy' },
  retryable: true, effect: 'notStarted' }

test('bounded map retries B only, admits partial results and preserves order', () => {
  const map = createMap(model, items, { scope, maxConcurrency: 2, maxAttempts: 2 })
  assert.deepEqual(map.outputSchema, { type: 'array', items: model.spec.output })
  const [a, b] = map.dispatch()
  assert.deepEqual(map.dispatch(), [])
  map.observe(success(a))
  const [c] = map.dispatch()
  assert.equal(map.observe({ ...b, outcome: error }), 'pending')
  const [retry] = map.dispatch()
  assert.deepEqual(retry, { ...b, attempt: 2 })
  assert.equal(map.observe(success(b)), 'stale')
  map.observe(success(c))
  assert.equal(map.observe(success(c)), 'duplicate')
  assert.throws(() => map.result(), /INCOMPLETE/)
  map.observe(success(retry))
  assert.deepEqual(map.result(), items.map(({ text }) => ({ label: text })))
  assert.deepEqual(map.dispatch(), [])
})

test('all six completion permutations preserve input order', () => {
  for (const permutation of ['012','021','102','120','201','210']) {
    const map = createMap(model, items, { scope, maxConcurrency: 3 })
    const tasks = map.dispatch()
    for (const index of permutation) map.observe(success(tasks[index]))
    assert.deepEqual(map.result(), items.map(({ text }) => ({ label: text })))
  }
})

test('empty map and immutable positional membership with equal values', () => {
  assert.deepEqual(createMap(model, [], { scope }).result(), [])
  const input = [{ text: 'a' }, { text: 'a' }]
  const map = createMap(model, input, { scope })
  input[1].text = 'changed'
  const [a] = map.dispatch()
  map.observe(success(a))
  const [b] = map.dispatch()
  assert.notEqual(a.id, b.id)
  assert.deepEqual(a.item, b.item)
})

test('scope separates repeated child keys and rejects unissued and conflicting results', () => {
  const child = parent => createMap(model, items.slice(0, 1), { scope: [...scope, parent], keys: ['a'] })
  const x = child('first')
  const [a] = x.dispatch()
  const [b] = child('second').dispatch()
  assert.throws(() => x.observe(success(b)), /UNKNOWN_MEMBER/)
  assert.throws(() => x.observe({ ...success(a), attempt: 2 }), /BAD_ATTEMPT/)
  assert.throws(() => x.observe({ ...a, outcome: { kind: 'success', value: {} } }), /INVALID_OUTCOME/)
  x.observe(success(a))
  assert.throws(() => x.observe({ ...a, outcome: error }), /CONFLICT/)
})

test('invalid inputs, duplicate keys and invalid limits fail before dispatch', () => {
  assert.throws(() => createMap(model, [...items, {}], { scope }), /INVALID_ITEM/)
  assert.throws(() => createMap(model, items, { scope, keys: ['A','B','A'] }), /DUPLICATE_KEY/)
  for (const maxConcurrency of [0, -1, 1.5, Infinity]) {
    assert.throws(() => createMap(model, items, { scope, maxConcurrency }), /INVALID_LIMIT/)
  }
})

test('uncertain effects and exhausted attempts stop admission', () => {
  for (const [maxAttempts, effect] of [[2, 'unknown'], [1, 'notStarted']]) {
    const map = createMap(model, items, { scope, maxAttempts })
    const [task] = map.dispatch()
    assert.equal(map.observe({ ...task, outcome: { ...error, effect } }), 'failed')
    assert.deepEqual(map.dispatch(), [])
    assert.throws(() => map.result(), /MAP_FAILED/)
  }
})
