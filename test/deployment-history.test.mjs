import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { packageExample } from '../tools/package-example.mjs'
import { preparePackage } from '../tools/package.mjs'
import { admitProviders } from '../tools/provider-bindings.mjs'
import { fixtureProvider } from '../tools/provider-example.mjs'
import { replayHistory } from '../tools/history.mjs'
import { readBinding } from '../tools/bindings.mjs'

const read = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url)))
const catalog = read('examples/plans/catalog.json')
const pin = value => 'sha256-' + createHash('sha256').update(JSON.stringify(value)).digest('hex')

// Drive only the existing S5 fixture subset. No live adapters or external effects.
for (const [i, trace] of read('conformance/replay.json').cases.entries()) {
  test('package, provider admission and journal agree for offline trace ' + i, () => {
    const pkg = packageExample(trace.plan)
    const { bundle, bindings, assets, deployment } = preparePackage(pkg, pkg.deployment, pkg.engine)
    const host = fixtureProvider(catalog)
    const choices = admitProviders(bundle, bindings, { registry:host.registry, assets, authorize:() => true })
    const { revision, plan } = bundle
    const execution = 'fixture-' + i
    const admission = { execution, revision, deployment, input:pin(trace.input) }
    const history = { schemaVersion:'1.0.0', ...admission, events:[] }
    function commit(kind, data) {
      history.events.push({ sequence:history.events.length + 1, kind, ...data })
      return replayHistory(JSON.parse(JSON.stringify(history)), admission)
    }

    const context = { input:trace.input, steps:Object.create(null) }
    const calls = []
    let cursor = 0
    let step = plan.start
    for (let count=0; count<plan.nodes.length; count++) {
      const node = plan.nodes.find(n => n.id === step)
      if (!node.slot) {
        const value = readBinding(node.return ?? node.payload, context)
        assert.deepEqual(node.fail ? {calls, error:node.fail, payload:value} : {calls, output:value}, trace.expected)
        assert.equal(cursor, trace.observations.length)
        const state = commit(node.fail ? 'terminated' : 'returned', {payload:pin(value)})
        assert.equal(state.checkpoints.length, calls.length)
        assert.ok(state.checkpoints.every(c => c.state.phase === 'completed'))
        assert.throws(() => replayHistory(history, {...admission, deployment:pin('upgrade')}), /ADMISSION_MISMATCH/)
        return
      }
      assert.deepEqual(choices.get(node.slot).operation, node.operation)
      const input = readBinding(node.input, context)
      const inputs = node.map ? input : [input]
      const deliveries = inputs.map((item, index) => {
        calls.push([step, item])
        const delivery = {schemaVersion:'1.0.0', execution, revision, step,
          itemPath:node.map ? [index] : [], effect:'effect-' + calls.length,
          attempt:1, delivery:'delivery-' + calls.length}
        commit('claimed', {delivery})
        return delivery
      })
      const outputs = []
      let failed = false
      for (let j=0; j<inputs.length; j++) {
        const observation = trace.observations[cursor++]
        assert.equal(observation.step, step)
        const index = node.map ? observation.index : 0
        const delivery = deliveries[index]
        if (observation.error) {
          assert.ok(Object.hasOwn(node.operation.errors, observation.error))
          commit('failed', {delivery, classification:'declared', code:observation.error, payload:pin({})})
          failed = true
        } else {
          commit('succeeded', {delivery, payload:pin(observation.output)})
          outputs[index] = observation.output
        }
      }
      if (!failed) context.steps[step] = {output:node.map ? outputs : outputs[0]}
      step = failed ? node.error : node.success
    }
    assert.fail('No terminal step')
  })
}
