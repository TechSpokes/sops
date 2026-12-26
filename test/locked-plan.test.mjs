import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compilePlan, catalogDigest } from '../tools/plan.mjs'
import { planExample } from '../tools/plan-example.mjs'

const read = path => readFileSync(new URL('../examples/' + path, import.meta.url), 'utf8')
for (const name of ['coffee-shop','repeated-review']) {
  test(name + ' locked plan is reproducible across serializations and rotations', () => {
    const expected = JSON.parse(read('plans/' + name + '.json'))
    const doc = JSON.parse(read('workflows/' + name + '.json'))
    const deps = planExample()
    assert.deepEqual(compilePlan(read('workflows/' + name + '.yaml'), deps), expected)
    for (let i=0; i<24; i++) {
      const entries = Object.entries(doc.steps)
      entries.push(entries.shift())
      doc.steps = Object.fromEntries(entries)
      deps.catalog.push(deps.catalog.shift())
      assert.equal(JSON.stringify(compilePlan(JSON.stringify(doc),deps)),JSON.stringify(expected))
    }
    doc.steps[doc.start].actor = 'other'
    assert.equal(compilePlan(JSON.stringify(doc),deps).revision, expected.revision)
    doc.steps[doc.start].input = { value: null }
    assert.notEqual(compilePlan(JSON.stringify(doc),deps).revision, expected.revision)
  })
}

test('reject altered resources, missing slots, duplicate providers and incompatible item types', () => {
  const source = read('workflows/repeated-review.yaml')
  const deps = planExample()
  const run = () => compilePlan(source, deps)
  const bytes = [...deps.sources.values()][0]
  bytes[0] ^= 1
  assert.throws(run, /INTEGRITY_MISMATCH/)
  bytes[0] ^= 1
  const op = deps.catalog.pop()
  assert.throws(run, /CATALOG_DRIFT/)
  deps.catalogIntegrity = catalogDigest(deps.catalog)
  assert.throws(run, /UNRESOLVED_OPERATION/)
  deps.catalog.push(op,op)
  assert.throws(run, /INVALID_CATALOG/)
  deps.catalog.pop()
  deps.catalogIntegrity = catalogDigest(deps.catalog)
  assert.throws(() => compilePlan(source.replace('/requirement/', '/order/'), deps), /ITEM_MISMATCH/)
  op.output.$ref = 'https://schemas.example.org/unknown/1'
  assert.throws(run, /UNLOCKED_PAYLOAD/)
})
