import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { admitProviders } from '../tools/provider-bindings.mjs'
import { fixtureProvider } from '../tools/provider-example.mjs'
import { probe, probeRecord } from '../tools/probe.mjs'

const read = name => JSON.parse(readFileSync(new URL('../examples/plans/' + name + '.json', import.meta.url)))
const catalog = read('catalog')
const coffee = read('coffee-shop')
function fixture() {
  const host = fixtureProvider(catalog)
  host.authorize = () => true
  const doc = host.bind(coffee)
  return { host, doc, run: () => admitProviders(coffee, doc, host) }
}

test('one slot per required operation across repeated calls and interchangeable implementations', () => {
  for (const plan of [coffee, read('repeated-review')]) {
    const choices = new Set()
    for (const version of ['1','2']) {
      const host = fixtureProvider(catalog, version)
      const doc = host.bind(plan)
      for (let i=0; i<32; i++) {
        doc.bindings.push(doc.bindings.shift())
        const selected = admitProviders(plan, doc, { ...host, authorize: () => true })
        assert.equal(selected.size, plan === coffee ? 6 : 2)
        for (const b of selected.values()) choices.add(b.implementation)
      }
    }
    assert.equal(choices.size, 2)
  }
})

test('reject provider drift even with a matching application declaration', () => {
  for (const field of ['contract','operation','input','output','errors','permissions',
    'cancellation','interaction','effects','idempotency']) {
    const { host, run } = fixture()
    host.provider.operations.find(op => op.operation === 'validate')[field] = 'changed'
    assert.throws(run, /PROVIDER_MISMATCH/)
  }
  for (const mutate of [
    h => h.registry.clear(), h => h.provider.bytes[0]++,
    h => h.assets.clear(), h => h.assets.values().next().value[0]++,
    h => h.provider.operations.push(h.provider.operations[0]),
    h => { h.authorize = () => false }, h => { h.provider.accepts = () => false }
  ]) {
    const { host, run } = fixture()
    mutate(host)
    assert.throws(run, /UNKNOWN_IMPLEMENTATION|ARTIFACT|PROVIDER_MISMATCH|DENIED|INVALID_CONFIGURATION/)
  }
  const { doc, run } = fixture()
  doc.bindings[0].resources = ['sha256-' + '0'.repeat(64)]
  assert.throws(run, /MISSING_ARTIFACT/)
})

test('admission alone cannot certify keyed behavior', async () => {
  const { run } = fixture()
  const spec = run().get('register').operation
  const binding = { spec, acceptsInput: () => true, acceptsOutput: v => v.id === 'one' }
  const context = { key: 'logical-1', grants: new Set(spec.permissions) }
  const seen = new Set()
  const adapter = ({ effect, key }) => {
    if (!seen.has(key)) effect('write')
    seen.add(key)
    return { kind:'success', value:{ id:'one' } }
  }
  await probeRecord(binding, adapter, {}, context)
  await assert.rejects(probeRecord(binding, ctx => {
    seen.clear()
    return adapter(ctx)
  }, {}, context), /REPLAY/)
  await assert.rejects(probe(binding, adapter, {}, { ...context, key:null }), /MISSING_KEY/)
})
