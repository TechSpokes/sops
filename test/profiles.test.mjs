import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkProfiles } from '../tools/profiles.mjs'

const read = name => JSON.parse(readFileSync(new URL('../examples/plans/' + name + '.json', import.meta.url))).plan
const version = '1.0.0'
const core = { profiles: { core: version }, interactions: ['requestReply'] }

test('preflight discovers collection requirements before dispatch', () => {
  assert.deepEqual(checkProfiles(read('coffee-shop'), core), ['core'])
  const review = read('repeated-review')
  assert.throws(() => checkProfiles(review, core), /PROFILE_MISMATCH collections/)
  assert.deepEqual(checkProfiles(review, { ...core, profiles: { core:version, collections:version } }), ['collections','core'])
})

test('unknown requirements, missing transitive dependencies and interaction drift fail closed', () => {
  const plan = read('coffee-shop')
  assert.throws(() => checkProfiles(plan, core, ['unknown']), /UNKNOWN_PROFILE/)
  assert.throws(() => checkProfiles(plan, { ...core, profiles: { core:version, human:version } }, ['human']), /durability/)
  assert.throws(() => checkProfiles(plan, { ...core, interactions: [] }), /UNSUPPORTED_INTERACTION/)
  assert.throws(() => checkProfiles(plan, { ...core, profiles: { core:'2.0.0' } }), /PROFILE_MISMATCH/)
})
