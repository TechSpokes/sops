import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkProfiles } from '../tools/profiles.mjs'

const read = path => JSON.parse(readFileSync(new URL('../examples/' + path + '.json', import.meta.url)))
const { engine, matrix } = read('profiles/matrix')
for (const row of matrix) test(row.id, () => {
  const run = () => checkProfiles(read('plans/' + row.plan), row.engine ?? engine, row.requirements)
  if (row.expected === 'ok') assert.ok(run().includes('core'))
  else assert.throws(run, e => e.message.split(' ')[0] === row.expected)
})

test('all profile subsets against every engine subset', () => {
  const names = ['core','collections','durability','messaging','human','artifacts']
  const subset = mask => Object.fromEntries(names.flatMap((n,i) => mask & (1<<i) ? [[n,'1.0.0']] : []))
  const bundle = read('plans/repeated-review')
  for (let need=0; need<64; need++) {
    const required = { ...matrix[1].requirements, profiles: subset(need) }
    const closure = need | 3 | (need & 56 ? 4 : 0)
    for (let have=0; have<64; have++) {
      const run = () => checkProfiles(bundle, { ...engine, profiles: subset(have) }, required)
      if ((have & closure) === closure) assert.deepEqual(run(), Object.keys(subset(closure)).sort())
      else assert.throws(run, /PROFILE_MISMATCH/)
    }
  }
})

test('reject drift and refuse to compose guarantees across unrelated tuples', () => {
  const bundle = read('plans/coffee-shop')
  const req = matrix[0].requirements
  const run = patch => checkProfiles(bundle, engine, { ...req, ...patch })
  assert.throws(() => run({revision:matrix[1].requirements.revision}), /REVISION_MISMATCH/)
  assert.throws(() => run({profiles:{unknown:'1.0.0'}}), /UNKNOWN_PROFILE/)
  assert.throws(() => run({mandatory:[]}), /INVALID_MANIFEST/)
  assert.throws(() => run({extensions:{constructor:'1.0.0'}}), /EXTENSION_MISMATCH/)
  const op = bundle.plan.nodes.find(n => n.operation).operation
  for (const [field, value] of Object.entries({ idempotency:'natural', interaction:'stream', cancellation:'none' })) {
    const previous = op[field]
    op[field] = value
    assert.throws(() => run({}), /UNSUPPORTED_GUARANTEE/)
    op[field] = previous
  }
})
