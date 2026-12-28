import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { analyze, readBinding } from '../tools/bindings.mjs'
import { checker } from '../tools/compatibility.mjs'
import Ajv from 'ajv/dist/2020.js'

const read = file => readFileSync(new URL('../examples/ports/' + file, import.meta.url))
const check = checker({
  lock: JSON.parse(read('lock.json')),
  sources: new Map([['https://schemas.example.org/payloads/1', read('payloads.json')]])
})
const str = { type: 'string' }
const list = items => ({ type: 'array', items })
const rec = properties => ({ type: 'object', properties, required: Object.keys(properties) })
const from = path => ({ from: path })
const literal = value => ({ value })

test('all 49 primitive type pairs agree with representative validator observations', () => {
  const ajv = new Ajv()
  const kinds = ['null','boolean','integer','number','string','object','array']
  const values = [null, true, 0, 0.25, '', {}, []]
  for (const type of kinds) {
    const subset = values.filter(ajv.compile({ type }))
    for (const target of kinds) {
      const observed = subset.map(ajv.compile({ type: target }))
      const expected = observed.every(Boolean) ? 'proven' : observed.some(Boolean) ? 'runtime' : 'incompatible'
      assert.equal(check(from('/x'), rec({ x: { type } }), { type: target }).status, expected, type + ' to ' + target)
    }
  }
})
const order = { $ref: 'https://schemas.example.org/order/1' }

test('bound deep grammar and reject malformed control records with source locations', () => {
  let binding = literal(null)
  for (let i = 0; i < 5000; i++) binding = { array: [binding] }
  assert.throws(() => readBinding(binding, {}), { code: 'BINDING_DEPTH', location: '/binding' })
  for (const [step, code] of [[null,'INVALID_EXIT'], [{ exits: [null] },'UNKNOWN_TARGET'],
    [{ exits: [], terminal: true, reads: null },'INVALID_READ']]) {
    assert.throws(() => analyze({ start: 'a', steps: { a: step } }), { code })
  }
})
const nested = { project: {
  source: from('/input'),
  body: { project: {
    source: from('/item/lines'),
    capture: { order: from('/item/id'), outer: from('/index') },
    body: { object: { order: from('/capture/order'), path: { array: [from('/capture/outer'), from('/index')] },
      code: from('/item') } }
  } }
} }

test('nested captures freeze parent values while index and item are local', () => {
  const data = { input: [{ id: 'a', lines: [null, 2] }, { id: 'b', lines: [] }] }
  assert.deepEqual(readBinding(nested, data), [[
    { order: 'a', path: [0,0], code: null }, { order: 'a', path: [0,1], code: 2 }
  ], []])
  const source = rec({ input: list(rec({ id: str, lines: list({}) })) })
  assert.equal(check(nested, source, { type: 'array' }).status, 'proven')
})

test('no implicit parent, graph or sibling capture even for empty lists', () => {
  for (const path of ['/capture/missing','/input','/steps/a/output','']) {
    const bad = structuredClone(nested)
    bad.project.body.project.body = from(path)
    assert.throws(() => readBinding(bad, { input: [] }), {
      code: 'OUT_OF_SCOPE', location: '/binding/project/body/project/body/from'
    })
  }
  const bad = structuredClone(nested)
  bad.project.body.project.capture.second = from('/capture/order')
  assert.throws(() => readBinding(bad, { input: [] }), /OUT_OF_SCOPE/)
})

test('projection preserves 10,000 items including duplicate and falsy values', () => {
  const input = Array.from({ length: 10000 }, (_, i) => ({ id: i % 7 }))
  const binding = { project: { source: from('/input'), body: from('/item/id') } }
  assert.deepEqual(readBinding(binding, { input }), input.map(x => x.id))
  assert.throws(() => readBinding(binding, { input: null }), { code: 'EXPECTED_ARRAY' })
  assert.equal(check(binding, rec({ input: list(rec({ id: { type: 'integer' } })) }),
    list({ type: 'number' })).status, 'proven')
  assert.equal(check(binding, rec({ input: list(rec({ id: str })) }), list({ type: 'number' })).status, 'runtime')
})

test('both conditional returns must satisfy the target even when one is not selected', () => {
  const binding = { choose: { when: from('/ok'), then: literal('ready'), else: literal(null) } }
  const source = rec({ ok: { type: 'boolean' } })
  assert.equal(readBinding(binding, { ok: false }), null)
  assert.equal(readBinding(binding, { ok: true }), 'ready')
  assert.throws(() => readBinding(binding, { ok: 1 }), /EXPECTED_BOOLEAN/)
  const result = check(binding, source, str, '/steps/finish/binding')
  assert.equal(result.status, 'incompatible')
  assert.deepEqual(result.diagnostics, [{ code: 'TYPE_MISMATCH', status: 'incompatible',
    location: '/steps/finish/binding/choose/else/value', expected: ['string'], found: ['null'] }])
  assert.equal(check(binding, source, { type: ['string','null'] }).status, 'proven')
  binding.choose.else = from('/missing')
  assert.equal(readBinding(binding, { ok: true }), 'ready')
  assert.equal(check(binding, source, str).status, 'runtime')
})

test('hidden reads inside captures and unselected branches cannot bypass join checks', () => {
  const source = from('/steps/load/output')
  const steps = {
    load: { exits: [{ target: 'finish', produces: true }, { target: 'finish', produces: false }] },
    finish: { terminal: true, exits: [] }
  }
  for (const binding of [
    { project: { source: literal([]), capture: { x: source }, body: from('/capture/x') } },
    { choose: { when: literal(true), then: literal(1), else: source } },
    { object: { 'a/b~': { array: [source] } } }
  ]) {
    steps.finish.binding = binding
    assert.throws(() => analyze({ start: 'load', steps }), { code: 'OUTPUT_UNAVAILABLE' })
  }
  assert.throws(() => analyze({ start: 'load', steps }),
    { location: '/steps/finish/binding/object/a~1b~0/array/0/from' })
})

test('locked resources, optional fields, nullable fields and narrower constraints', () => {
  const source = rec({ input: order })
  assert.equal(check(from('/input'), source, order).status, 'proven')
  assert.equal(check(from('/input/description'), source, str).status, 'proven')
  assert.equal(check(from('/input'), source, { $ref: 'https://example.org/unknown' }).status, 'incompatible')
  assert.equal(check(from('/input'), { ...source, required: [] }, order).status, 'runtime')
  assert.equal(check(from('/input'), rec({ input: { type: ['null','string'] } }), str).status, 'runtime')
  assert.equal(check(literal('x'), {}, { ...str, minLength: 3 }).status, 'runtime')
  assert.equal(check(literal(1.5), {}, { type: 'integer' }).status, 'runtime')
  assert.equal(check(literal(false), {}, order).status, 'incompatible')
})

test('reject malformed shapes and preserve keys that resemble object internals', () => {
  for (const value of [null, [], {}, { project: {} }, { choose: { when: literal(true) } },
    { array: [42] }, { from: '/x', value: 1 }, { object: { x: { unknown: true } } }]) {
    assert.throws(() => readBinding(value, {}), /INVALID_BINDING/)
  }
  const binding = { object: { ['__proto__']: literal(2), constructor: literal(3) } }
  assert.deepEqual(readBinding(binding, {}), { ['__proto__']: 2, constructor: 3 })
})
