import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { projectPlan } from '../tools/plan.mjs'

const source = name => readFileSync(new URL('../examples/workflows/' + name, import.meta.url), 'utf8')
for (const name of ['coffee-shop', 'repeated-review']) {
  test(name + ' projects stable operation keys, policies and source pointers', () => {
    const doc = JSON.parse(source(name + '.json'))
    const result = projectPlan(source(name + '.yaml'))
    doc.steps = Object.fromEntries(Object.entries(doc.steps).reverse())
    assert.equal(JSON.stringify(projectPlan(JSON.stringify(doc))), JSON.stringify(result))
    for (const node of result.plan.nodes) {
      const step = doc.steps[node.id]
      assert.equal(result.sourceMap[node.id].pointer, '/steps/' + node.id)
      assert.deepEqual(node.operation, doc.requires[step.call])
      assert.deepEqual(node.map, step.map)
      assert.equal(node.success, step.success)
      assert.equal(node.error, step.error)
    }
    doc.steps[doc.start].actor = 'alternate'
    const changed = projectPlan(JSON.stringify(doc))
    assert.deepEqual(changed.plan, result.plan)
    assert.notDeepEqual(changed.sourceMap, result.sourceMap)
    doc.steps[doc.start].call = 'missing'
    assert.throws(() => projectPlan(JSON.stringify(doc)), /UNKNOWN_SLOT/)
  })
}
