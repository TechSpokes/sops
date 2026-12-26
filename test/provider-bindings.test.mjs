import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolveBindings } from '../tools/provider-bindings.mjs'

const pin = char => 'sha256-' + char.repeat(64)
const bundle = JSON.parse(readFileSync(new URL('../examples/plans/repeated-review.json', import.meta.url)))
function fixture() {
  const bindings = bundle.plan.nodes.filter(n => n.slot).map(({ slot, operation }) => ({
    slot, operation: structuredClone(operation), adapter: 'org.example.fixture',
    implementation: pin('1'), configuration: pin('2'), credentialRef: 'fixture'
  }))
  return { schemaVersion: '1.0.0', bindings }
}

test('two operations share an adapter and a compatible alternate leaves the plan intact', () => {
  const doc = fixture()
  const resolve = () => resolveBindings(bundle, doc, () => true)
  const first = resolve()
  assert.equal(first.size, 2)
  const entry = doc.bindings[0]
  entry.implementation = pin('3')
  assert.equal(resolve().get(entry.slot).implementation, pin('3'))
  assert.equal(first.get(entry.slot).implementation, pin('1'))
  assert.throws(() => resolveBindings(bundle, doc), /DENIED/)
  assert.throws(() => resolveBindings(bundle, doc, async () => true), /DENIED/)
})

test('reject incomplete, ambiguous or incompatible operation choices', () => {
  const doc = fixture()
  const resolve = () => resolveBindings(bundle, doc, () => true)
  doc.bindings.push(doc.bindings[0])
  assert.throws(resolve, /DUPLICATE_SLOT/)
  doc.bindings.splice(1)
  assert.throws(resolve, /MISSING_SLOT/)
  for (const change of [{operation:'other'}, {contract:'https://example.org/other/1'},
    {permissions:['other']}, {effects:'write'}, {output:{$ref:'https://example.org/other/1'}}]) {
    const next = fixture()
    Object.assign(next.bindings[0].operation, change)
    assert.throws(() => resolveBindings(bundle, next, () => true), /MISMATCH|INVALID/)
  }
  const unsafe = fixture()
  unsafe.bindings[0].credential = 'forbidden'
  assert.throws(() => resolveBindings(bundle, unsafe, () => true), /INVALID_BINDINGS/)
})
