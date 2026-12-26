import test from 'node:test'
import assert from 'node:assert/strict'
import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'

const load = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url)))
const valid = new Ajv().compile(load('schemas/execution/1.0.0.schema.json'))
const vectors = load('conformance/transitions.json').cases
const identity = (id, itemPath) => ({
  schemaVersion: '1.0.0', revision: 'plan-v1', step: 'review', itemPath,
  ...vectors.find(c => c.id === id).expected.effects[0]
})

test('claim and retry keep logical identity across nested item restarts', () => {
  const first = identity('claim', [2,0])
  const retry = JSON.parse(JSON.stringify(identity('retry', [2,0])))
  assert.ok(valid(first) && valid(retry))
  const { attempt, delivery, ...logical } = first
  assert.deepEqual(retry, { ...logical, attempt: attempt + 1, delivery: 'b' })
  assert.notEqual(delivery, retry.delivery)
  assert.ok(valid(identity('claim', [])))
})

test('require pinned revision and bounded attempt and item indices', () => {
  for (const patch of [{ revision: '' }, { step: 'bad/key' }, { itemPath: [-1] },
    { itemPath: [0.5] }, { attempt: 0 }, { attempt: 2 ** 53 }, { delivery: '' }]) {
    assert.equal(valid({ ...identity('claim', []), ...patch }), false)
  }
})
