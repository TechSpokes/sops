import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { decisions, needs, operation } from '../tools/v2/describe.mjs'
import { readSystem } from '../tools/v2/read.mjs'

const example = name => readSystem(fileURLToPath(new URL(`../examples/v2/${name}/sops.yaml`, import.meta.url)))
const schema = name => ({ $ref: `schemas.yaml#/components/schemas/${name}` })

test('what a unit keeps is derived from its operations', () => {
  const need = needs(example('coffee-shop'))
  const keep = Object.fromEntries(need.keep.map(thing => [`${thing.unit} ${thing.name}`, thing]))
  // The price list is retrieved and stored by nothing: whoever runs the shop gives it.
  assert.equal(keep['coffee.shop.register prices'].given, true)
  assert.deepEqual(keep['coffee.shop.register prices'].stored, [])
  // The orders are stored by the operation that records them.
  assert.equal(keep['coffee.shop.register orders'].given, false)
  assert.deepEqual(keep['coffee.shop.register orders'].stored, ['coffee.record-order.start'])
})

test('a run starts at a procedure the root provides', () => {
  assert.deepEqual(needs(example('coffee-shop')).start, [
    { procedure: 'coffee.order-drink', unit: 'coffee.shop.customer' },
    { procedure: 'coffee.list-drinks', unit: 'coffee.shop.counter' }
  ])
})

test('a decision names its rule, its outcomes and where each thing it knows comes from', () => {
  const [sort] = decisions(example('refund'))
  assert.equal(sort.address, 'org.example.handle-refund.sort')
  assert.deepEqual(sort.units, ['org.example.support.desk'])
  assert.match(sort.rule, /at most the limit/)
  assert.deepEqual(sort.outcomes, ['refuse', 'approve', 'pay'])
  assert.deepEqual(sort.knows, [{
    name: 'proposal',
    place: '/data/proposal',
    from: [{
      step: 'org.example.handle-refund.draft',
      definition: 'The desk asks for a proposed decision and waits for it.',
      calls: ['org.example.propose-decision'],
      units: ['org.example.support.assistant']
    }]
  }])
  assert.deepEqual(sort.kept, ['limit'])
})

test('a thing given at the start is known from the start', () => {
  const held = decisions(example('coffee-shop')).find(one => one.address === 'coffee.take-order.paid')
  assert.deepEqual(held.knows.map(known => known.from.map(from => from.step)), [['coffee.take-order.pay']])
  const system = example('sync')
  system.procedures.get('org.example.sync-customers').steps.more.reads = { next: '/parameters/next' }
  assert.deepEqual(decisions(system)[0].knows[0].from, [{ given: 'parameters' }])
})

test('an operation is complete for the one who implements it', () => {
  const system = example('refund')
  // What the step says is the default of what the operation says.
  assert.deepEqual(operation(system, 'org.example.find-order.start'), {
    id: 'org.example.find-order.start.operation',
    name: 'Find order start operation',
    definition: 'Returns the order with the number it receives.',
    details: 'A request about an order that does not exist cannot be handled. The operation then fails.',
    receives: schema('FindOrderParameters'),
    returns: schema('FindOrderData'),
    retrieves: { orders: schema('Orders') },
    repeatable: true
  })
  // The operation of a step that routes returns one of the landing points.
  assert.deepEqual(operation(system, 'org.example.handle-refund.sort').returns, { enum: ['refuse', 'approve', 'pay'] })
  // A step without an operation has none.
  assert.equal(operation(system, 'org.example.handle-refund.pay'), null)
})
