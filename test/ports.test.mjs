import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compose as prepare } from '../tools/compose.mjs'
import { probe, probeRecord } from '../tools/probe.mjs'

const read = file => JSON.parse(readFileSync(new URL('../examples/ports/' + file, import.meta.url)))
const catalog = read('contracts.json')
const example = read('orders.json')
const resources = {
  lock: read('lock.json'),
  sources: new Map([['https://schemas.example.org/payloads/1',
    readFileSync(new URL('../examples/ports/payloads.json', import.meta.url))]])
}
const compose = (catalog, app) => prepare(catalog, app, resources).application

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
  errors: {}, input: example.components.orders.provides[0].input
})) {
  test('incompatible ' + field + ' rejected before dispatch', () => {
    const copy = structuredClone(example)
    copy.components.model.provides[0][field] = value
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

test('all payloads require a matching digest and a registered identity', () => {
  assert.throws(() => prepare(catalog, example), /MISSING_LOCK/)
  const drift = structuredClone(resources)
  drift.sources.values().next().value[0] ^= 1
  assert.throws(() => prepare(catalog, example, drift), /INTEGRITY_MISMATCH/)
  for (const select of [p => p.input, p => p.output, p => p.errors.unavailable]) {
    const altered = structuredClone(catalog)
    select(altered.at(-1)).$ref = 'https://schemas.example.org/unknown/1'
    assert.throws(() => compose(altered, example), /UNLOCKED_PAYLOAD/)
  }
})

test('multi-operation matching checks every declaration independent of order', () => {
  const app = structuredClone(example)
  const ports = app.components.model.provides
  ports.reverse()
  assert.deepEqual(compose(catalog, app), app)
  ports.push(ports[0])
  assert.throws(() => compose(catalog, app), /DUPLICATE_PROVISION/)
  ports.pop()
  ports[0].effects = 'read'
  assert.throws(() => compose(catalog, app), /INCOMPATIBLE_PORT/)
  ports.shift()
  assert.throws(() => compose(catalog, app), /WRONG_PORT/)
})

test('binding snapshots isolate host decisions from later caller edits', () => {
  const data = structuredClone(catalog)
  const plan = prepare(data, example, resources)
  data[2].input.$ref = 'changed'
  plan.application.bindings.classification.model = 'other'
  const binding = plan.bind('classification', 'model')
  assert.equal(binding.provider, 'model')
  assert.ok(binding.acceptsInput({ text: 'sample' }))
  assert.throws(() => plan.bind('classification', 'constructor'), /UNKNOWN_SLOT/)
})

const plan = prepare(catalog, example, resources)
const model = plan.bind('classification', 'model')
const audit = plan.bind('classification', 'audit')
const request = { text: 'sample' }
const context = { grants: new Set(['invokeModel', 'savePrediction']), key: 'one' }
const prediction = { kind: 'success', value: { label: 'standard' } }
const receipt = { kind: 'success', value: { id: 'one' } }

test('preflight denies invalid requests without calling an adapter', async () => {
  let calls = 0
  const adapter = () => { calls++ }
  await assert.rejects(probe(model, adapter, request), /DENIED/)
  await assert.rejects(probe(model, adapter, {}, context), /INPUT/)
  await assert.rejects(probe(audit, adapter, prediction.value, { grants: context.grants }), /MISSING_KEY/)
  await assert.rejects(probe(model, adapter, request, { ...context, signal: AbortSignal.abort() }), /CANCELLED/)
  assert.equal(calls, 0)
})

test('typed success and failure results, effect limits and cooperative cancellation', async () => {
  const run = adapter => probe(model, adapter, request, context)
  const unavailable = { kind: 'error', code: 'unavailable', value: { message: 'busy' } }
  assert.deepEqual((await run(() => unavailable)).result, unavailable)
  assert.deepEqual((await run(() => prediction)).result, prediction)
  await assert.rejects(run(() => receipt), /OUTPUT/)
  await assert.rejects(run(() => ({ ...unavailable, code: 'unexpected' })), /ERROR_PAYLOAD/)
  await assert.rejects(run(() => ({ ...unavailable, value: {} })), /ERROR_PAYLOAD/)
  await assert.rejects(run(({ effect }) => effect('write')), /EFFECT/)
  await assert.rejects(run(({ effect }) => {
    try { effect('write') } catch { return prediction }
  }), /EFFECT/)
  const controller = new AbortController()
  await assert.rejects(probe(model, ({ effect }) => {
    controller.abort()
    effect('read')
    return prediction
  }, request, { ...context, signal: controller.signal }), /CANCELLED/)
})

test('a keyed write must replay the receipt without repeating the effect', async () => {
  const seen = new Set()
  const record = ({ operation, key, effect }) => {
    assert.equal(operation, 'record')
    if (!seen.has(key)) effect('write')
    seen.add(key)
    return receipt
  }
  assert.deepEqual(await probeRecord(audit, record, prediction.value, context), receipt)
  const broken = ({ effect }) => { effect('write'); return receipt }
  await assert.rejects(probeRecord(audit, broken, prediction.value, context), /REPLAY/)
  let first = true
  await assert.rejects(probeRecord(audit, ({ effect }) => {
    if (!first) return { ...receipt, value: { id: 'different' } }
    first = false
    effect('write')
    return receipt
  }, prediction.value, context), /REPLAY/)
})

test('fixture and JSON transport adapters dispatch the same named slot offline', async () => {
  const fixture = ({ operation, input }) => {
    assert.equal(operation, 'predict')
    assert.deepEqual(input, request)
    return prediction
  }
  const remote = async ({ operation, input }) => {
    const body = JSON.stringify({ operation, input })
    const response = Response.json(fixture(JSON.parse(body)))
    return response.json()
  }
  for (const [kind, adapter] of Object.entries({ fixture, remote })) {
    const copy = structuredClone(example)
    copy.components.model.kind = kind
    const slot = prepare(catalog, copy, resources).bind('classification', 'model')
    assert.deepEqual((await probe(slot, adapter, request, context)).result, prediction)
  }
})

test('a same-name operation from another contract cannot satisfy a slot', () => {
  const copy = structuredClone(example)
  const other = copy.components.model.provides[0]
  other.contract = 'https://contracts.example.org/other/1'
  assert.throws(() => compose([...catalog, other], copy), /WRONG_PORT/)
})
