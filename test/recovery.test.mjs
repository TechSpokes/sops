import test from 'node:test'
import assert from 'node:assert/strict'
import { begin, memoryStore, transition } from '../tools/recovery.mjs'

const identity = { execution: 'run-1', effect: 'save-1' }
const first = { ...identity, kind: 'claim', delivery: 'delivery-1' }
const initial = () => begin(identity.execution, identity.effect)
const restart = store => memoryStore(JSON.parse(JSON.stringify(store.read())))

test('a persisted pending write survives restart and only one claimant wins', () => {
  const store = restart(memoryStore(initial()))
  const version = store.read().version
  const [delivery] = store.commit(version, first)
  assert.equal(delivery.attempt, 1)
  assert.throws(() => store.commit(version, { ...first, delivery: 'other' }), /VERSION_CONFLICT/)
  const copy = restart(store)
  assert.throws(() => copy.commit(1, first), /NOT_PENDING/)
  assert.equal(copy.read().phase, 'claimed')
})

test('lost reply survives restart and reconciliation produces no further write', () => {
  const store = memoryStore(initial())
  const [delivery] = store.commit(0, first)
  assert.deepEqual(store.commit(1, { ...delivery, kind: 'unknown' }), [])
  const copy = restart(store)
  assert.throws(() => copy.commit(2, first), /NOT_PENDING/)
  const confirmed = { ...delivery, kind: 'confirmed', receipt: 'receipt-1' }
  assert.deepEqual(copy.commit(2, confirmed), [])
  assert.deepEqual(copy.commit(3, confirmed), [])
  assert.equal(copy.read().version, 3)
  assert.throws(() => copy.commit(3, { ...confirmed, receipt: 'different' }), /INVALID_TRANSITION/)
  assert.equal(copy.read().receipt, 'receipt-1')
})

test('only fenced non-execution permits another attempt with a new delivery', () => {
  const store = memoryStore(initial())
  const [prior] = store.commit(0, first)
  store.commit(1, { ...prior, kind: 'unknown' })
  store.commit(2, { ...prior, kind: 'fencedNotStarted' })
  assert.throws(() => store.commit(3, first), /INVALID_DELIVERY/)
  const [next] = store.commit(3, { ...first, delivery: 'delivery-2' })
  assert.equal(next.attempt, 2)
  assert.equal(next.effect, prior.effect)
  assert.throws(() => store.commit(4, { ...prior, kind: 'confirmed', receipt: 'old' }), /STALE_OBSERVATION/)
  assert.equal(store.read().version, 4)
})

test('replay is pure and scoped to one execution and effect', () => {
  const state = initial()
  assert.deepEqual(transition(state, first), transition(state, first))
  assert.deepEqual(state, initial())
  for (const field of ['execution', 'effect']) {
    assert.throws(() => transition(state, { ...first, [field]: 'other' }), /WRONG_EFFECT/)
  }
})
