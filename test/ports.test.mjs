import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compose } from '../tools/compose.mjs'

const read = file => JSON.parse(readFileSync(new URL('../examples/ports/' + file, import.meta.url)))
const catalog = read('contracts.json')
const example = read('orders.json')

test('equal operation names remain distinct across contracts', () => {
  const second = { ...catalog[0], contract: 'https://contracts.example.org/other/1' }
  assert.deepEqual(compose([...catalog, second], example), example)
})

test('fixture and remote compositions preserve the public workflow and its nested slots', () => {
  const fixture = compose(catalog, example)
  const remote = structuredClone(example)
  remote.components.model.kind = 'remote'
  const result = compose(catalog, remote)
  assert.equal(result.components.model.kind, 'remote')
  assert.deepEqual(result.components.orders, fixture.components.orders)
  assert.deepEqual(result.bindings, fixture.bindings)
})

for (const [field, value] of Object.entries({
  effects: 'write', cancellation: 'none', idempotency: 'none', permissions: ['admin'],
  errors: {}, input: example.components.orders.provides.input
})) {
  test('incompatible ' + field + ' rejected before dispatch', () => {
    const copy = structuredClone(example)
    copy.components.model.provides[field] = value
    assert.throws(() => compose(catalog, copy), /INCOMPATIBLE_PORT model/)
  })
}

for (const [error, change] of [
  ['MISSING_SLOT', d => delete d.bindings.classification.model],
  ['UNKNOWN_SLOT', d => { d.bindings.orders.extra = 'model' }],
  ['MISSING_COMPONENT', d => { d.bindings.orders.classifier = 'missing' }],
  ['WRONG_PORT', d => { d.bindings.orders.classifier = 'model' }],
  ['CYCLE', d => { d.bindings.classification.model = 'orders' }],
  ['INVALID_COMPOSITION', d => { d.components.model.endpoint = 'https://example.org/' }]
]) {
  test(error, () => {
    const copy = structuredClone(example)
    change(copy)
    assert.throws(() => compose(catalog, copy), new RegExp(error))
  })
}

test('even identical catalog entries must have unique qualified names', () => {
  assert.throws(() => compose([...catalog, catalog[0]], example), /DUPLICATE_PORT/)
})
