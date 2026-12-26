import test from 'node:test'
import assert from 'node:assert/strict'
import { begin, memoryStore } from '../tools/recovery.mjs'
import { beginJoin, joinTransition, beginPublication, publicationTransition } from '../tools/recovery-boundaries.mjs'

const restart = (store, reducer) => memoryStore(JSON.parse(JSON.stringify(store.read())), reducer)
const send = (store, event) => store.commit(store.read().version, event)
const write = { execution: 'run', effect: 'save' }
const cancel = { ...write, kind: 'cancel' }
const claim = { ...write, kind: 'claim', delivery: 'delivery' }

test('cancel wins before dispatch and rejects a stale claimant', () => {
  const store = memoryStore(begin('run','save'))
  send(store, cancel)
  send(store, cancel)
  assert.equal(store.read().version, 1)
  assert.throws(() => store.commit(0, claim), /VERSION_CONFLICT/)
  assert.throws(() => send(restart(store), claim), /NOT_PENDING/)
})

for (const timing of ['claimed', 'uncertain']) {
  for (const kind of ['confirmed','fencedNotStarted']) {
    test('cancel during ' + timing + ' reconciles ' + kind + ' without retry', () => {
      const store = memoryStore(begin('run','save'))
      const [delivery] = send(store, claim)
      if (timing === 'uncertain') send(store, { ...delivery, kind: 'unknown' })
      send(store, cancel)
      const recovered = restart(store)
      assert.equal(recovered.read().phase, 'uncertain')
      assert.deepEqual(send(recovered, { ...delivery, kind, receipt: 'saved' }), [])
      assert.equal(recovered.read().phase, kind === 'confirmed' ? 'completed' : 'cancelled')
      assert.ok(recovered.read().cancelRequested)
      assert.throws(() => send(recovered, claim), /NOT_PENDING/)
    })
  }
}

const join = { execution: 'run', join: 'group' }
const arrival = key => ({ ...join, key, kind: 'arrive', receipt: 'receipt-' + key })
const action = observation => ({ ...join, kind: 'continuation', observation })

test('all 120 arrival orders with duplicate delivery and restart after every commit', () => {
  function* permutations(keys) {
    if (!keys.length) yield []
    for (const key of keys) {
      for (const rest of permutations(keys.filter(k => k !== key))) yield [key,...rest]
    }
  }
  const keys = ['a','b','c','__proto__','constructor']
  let count = 0
  for (const order of permutations(keys)) {
    let store = memoryStore(beginJoin('run','group',keys), joinTransition)
    for (const key of order) {
      assert.equal(store.read().continuation, undefined)
      send(store, arrival(key))
      store = restart(store, joinTransition)
      send(store, arrival(key))
    }
    const { version, continuation } = store.read()
    assert.equal(version, keys.length)
    const request = action({ ...claim, effect: continuation.effect })
    const [issued] = store.commit(version, request)
    assert.throws(() => store.commit(version, request), /VERSION_CONFLICT/)
    assert.throws(() => send(store, request), /NOT_PENDING/)
    send(store, action({ ...issued, kind: 'confirmed', receipt: 'done' }))
    send(store, arrival(order.at(-1)))
    assert.equal(store.read().continuation.attempt, 1)
    assert.equal(store.read().continuation.phase, 'completed')
    count++
  }
  assert.equal(count, 120)
})

test('incomplete and cancelled joins cannot create continuations', () => {
  assert.throws(() => beginJoin('run','group',['x','x']), /INVALID_JOIN/)
  assert.equal(beginJoin('run','group',[]).continuation.phase, 'pending')
  const store = memoryStore(beginJoin('run','group',['a','b']), joinTransition)
  send(store, arrival('a'))
  assert.throws(() => send(store, { ...arrival('a'), receipt: 'other' }), /CONFLICTING_RECEIPT/)
  assert.throws(() => send(store, arrival('c')), /INVALID_ARRIVAL/)
  send(store, { ...join, kind: 'cancel' })
  assert.throws(() => send(store, arrival('b')), /CANCELLED/)
  assert.equal(store.read().continuation, undefined)
})

test('cancel at the join and after claim respects the external write boundary', () => {
  for (const issued of [true,false]) {
    const store = memoryStore(beginJoin('run','group',['a']), joinTransition)
    send(store, arrival('a'))
    const request = action({ ...claim, effect: store.read().continuation.effect })
    const delivery = issued && send(store, request)[0]
    send(store, { ...join, kind: 'cancel' })
    assert.equal(store.read().continuation.phase, issued ? 'uncertain' : 'cancelled')
    assert.throws(() => send(store, request), /NOT_PENDING/)
    if (issued) send(store, action({ ...delivery, kind: 'confirmed', receipt: 'done' }))
  }
})

const identity = { execution: 'run', artifact: 'report' }
const previous = { revision: 1, digest: '0'.repeat(64) }
const create = () => memoryStore(beginPublication('run','report',previous), publicationTransition)
const stage = revision => ({ ...identity, kind: 'stage', revision, bytes: Buffer.from('new') })
const approve = candidate => ({ ...identity, kind: 'approve', candidate, approval: 'decision', actor: 'reviewer' })
const publish = candidate => ({ ...identity, kind: 'publish', candidate, approval: 'decision', bytes: Buffer.from('new') })

test('restaging identical bytes invalidates approval and stale publisher snapshots', () => {
  const store = create()
  send(store, stage(2))
  const old = store.read().candidate
  send(store, approve(old))
  send(store, stage(3))
  const now = store.read().candidate
  assert.equal(now.digest, old.digest)
  assert.throws(() => store.commit(2, publish(old)), /VERSION_CONFLICT/)
  assert.throws(() => send(store, approve(old)), /STALE_CANDIDATE/)
  assert.throws(() => send(store, publish(now)), /APPROVAL_REQUIRED/)
  assert.throws(() => send(store, stage(2)), /STALE_REVISION/)
  assert.deepEqual(store.read().published, previous)
})

test('publication switches only verified content and retains the approval identity', () => {
  const store = create()
  send(store, stage(2))
  const candidate = store.read().candidate
  assert.throws(() => send(store, { ...approve(candidate), artifact: 'other' }), /WRONG_ARTIFACT/)
  assert.throws(() => send(store, approve({ ...candidate, digest: previous.digest })), /STALE_CANDIDATE/)
  send(store, approve(candidate))
  send(store, approve(candidate))
  assert.throws(() => send(store, { ...approve(candidate), actor: 'other' }), /APPROVAL_CONFLICT/)
  const resumed = restart(store, publicationTransition)
  assert.throws(() => send(resumed, { ...publish(candidate), bytes: Buffer.from('changed') }), /CONTENT_CHANGED/)
  assert.throws(() => send(resumed, { ...publish(candidate), approval: 'other' }), /APPROVAL_REQUIRED/)
  assert.deepEqual(resumed.read().published, previous)
  send(resumed, publish(candidate))
  assert.deepEqual(resumed.read().published, { ...candidate, approval: { id: 'decision', actor: 'reviewer', ...candidate } })
  assert.throws(() => send(resumed, publish(candidate)), /STALE_CANDIDATE/)
})

test('cancellation never replaces the visible revision', () => {
  const store = create()
  send(store, stage(2))
  const candidate = store.read().candidate
  send(store, approve(candidate))
  send(store, { ...identity, kind: 'cancel' })
  assert.throws(() => send(store, publish(candidate)), /CANCELLED/)
  assert.deepEqual(store.read().published, previous)
})
