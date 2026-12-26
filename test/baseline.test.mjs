import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import Ajv from 'ajv/dist/2020.js'
import { parse } from 'yaml'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const base = parse(read('../base.sops'))
const shop = parse(read('../examples/coffee-shop.sops'))

// The draft mixes schema keywords and metadata. Reproduce its permissive
// interpretation in isolation without teaching the validator custom inheritance.
const compile = schema => new Ajv({ strict: false }).compile({
  concepts: { ...base.concepts, ...shop.concepts },
  ...schema
})

test('draft: the concept wrapper loses the required beverage fields', () => {
  const ref = shop.concepts.OrderContext.schema.properties._payload.properties.beverage.$ref
  assert.equal(compile({ $ref: ref })({}), true)
  const beverage = compile({ $ref: ref + '/schema' })
  assert.equal(beverage({}), false)
  assert.equal(beverage({ id: 'B', name: 'Tea', size: 'small', nature: 'physical' }), true)
})

test('draft: the payment failure edge targets a step but has an undeclared name', () => {
  const steps = shop.concepts.Cashier._steps
  const schema = base.concepts.Step.schema
  const fields = schema.properties._operation.properties
  const payment = steps.process_order
  assert.ok(Object.hasOwn(fields, '_on_error'))
  assert.ok(!Object.hasOwn(fields, '_on_failure'))
  assert.equal(payment._operation._on_success, 'record_order')
  assert.ok(Object.hasOwn(steps, 'record_order'))
  assert.equal(payment._operation._on_failure, 'payment_failed')
  assert.equal(steps[payment._operation._on_failure]._terminate._status, 'error')
  const accepts = compile(schema)
  assert.equal(accepts(payment), true)
  assert.equal(accepts({}), true)
  assert.equal(accepts({ _operation: {} }), false)
})

const { keys, deliveries, expected } = JSON.parse(read('review.json'))
const successes = deliveries.filter(d => Object.hasOwn(d, 'output'))

// Test oracle for one already-scoped collection of accepted completions.
function join(members, results) {
  const pending = new Set(members)
  if (pending.size !== members.length) throw Error('duplicate key')
  const outputs = new Map()
  for (const { key, output } of results) {
    if (outputs.has(key)) {
      if (!isDeepStrictEqual(outputs.get(key), output)) throw Error('conflict')
    } else {
      if (!pending.delete(key)) throw Error('unknown key')
      outputs.set(key, output)
    }
  }
  if (pending.size) throw Error('incomplete')
  return members.map(key => outputs.get(key))
}

test('map: preserve source order and nested lists across retries and redelivery', () => {
  assert.equal(new Set(deliveries.map(d => JSON.stringify([d.key, d.attempt]))).size, 4)
  assert.deepEqual(join(keys, successes), expected)
  assert.deepEqual(join(keys, successes.toReversed()), expected)
  assert.deepEqual(join([], []), [])
  assert.deepEqual(join(['C'], [successes[0]]), [expected[2]])
})

test('map: matching counts do not guarantee matching membership', () => {
  const [a, b, c] = keys.map(key => successes.find(result => result.key === key))
  assert.throws(() => join(keys, [a, b, b]), /incomplete/)
  assert.throws(() => join(['A', 'A'], []), /duplicate key/)
  assert.throws(() => join(['A'], [c]), /unknown key/)
  assert.throws(() => join(['A'], [a, { ...a, output: {} }]), /conflict/)
})
