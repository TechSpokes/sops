import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { replayHistory, appendReceipt } from '../tools/history.mjs'
import { validateCheckpoint } from '../tools/checkpoint.mjs'

const example = JSON.parse(readFileSync(new URL('../examples/history.json', import.meta.url)))
const fold = events => replayHistory({ ...example, events }, example)
const prefix = n => structuredClone(example.events.slice(0, n))
const event = (sequence, kind, props = {}) => ({sequence, kind, ...props})

test('trusted head detects truncation and identical receipts never advance it', () => {
  const first = { ...example, events:prefix(4) }
  const { sequence, ...receipt } = example.events[4]
  const next = appendReceipt(first, { ...example, headVersion:4 }, receipt)
  assert.equal(next.changed, true)
  assert.deepEqual(next.history.events, prefix(5))
  assert.throws(() => replayHistory(first, { ...example, headVersion:5 }), /HEAD_MISMATCH/)
  const again = appendReceipt(example, { ...example, headVersion:8 }, receipt)
  assert.equal(again.changed, false)
  assert.deepEqual(again.history, example)
  for (const change of [{ payload:example.input }, { usage:{inputUnits:1,outputUnits:1} }]) {
    assert.throws(() => appendReceipt(example, example, { ...receipt, ...change }), /CONFLICTING_RECEIPT/)
  }
})

test('restart at every sequential commit projects valid S3 states without proposals', () => {
  const phases = [[],['claimed'],['uncertain'],['pending'],['claimed'],['completed'],
    ['completed','claimed'],['completed','completed'],['completed','completed']]
  for (const [i, expected] of phases.entries()) {
    const events = prefix(i)
    const result = fold(events)
    assert.deepEqual(result, fold(JSON.parse(JSON.stringify(events))))
    assert.equal(result.version, i)
    assert.deepEqual(result.checkpoints.map(c => c.state.phase), expected)
    for (const c of result.checkpoints) validateCheckpoint(c)
    assert.equal(result.terminal?.kind, i === 8 ? 'returned' : undefined)
    assert.equal(Object.hasOwn(result, 'effects'), false)
  }
  assert.deepEqual(fold(prefix(8)).checkpoints[0].state.deliveries, ['initial','second'])
})

test('fencing requires evidence, fresh attempt identity and the same logical effect', () => {
  const retry = prefix(4).at(-1)
  assert.throws(() => fold([...prefix(2), { ...retry, sequence:3 }]), /DUPLICATE_CLAIM/)
  for (const change of [{attempt:1},{attempt:3},{delivery:'initial'},{effect:'other'}]) {
    const events = prefix(4)
    Object.assign(events[3].delivery, change)
    assert.throws(() => fold(events), /CLAIM|ATTEMPT/)
  }
  const stale = prefix(5)
  stale[4].delivery = stale[0].delivery
  assert.throws(() => fold(stale), /WRONG_DELIVERY/)
  const missing = prefix(3)
  delete missing[2].evidence
  assert.throws(() => fold(missing), /INVALID_HISTORY/)
  assert.throws(() => fold([...prefix(1),event(2,'returned',{payload:example.input})]), /UNRESOLVED/)
  assert.throws(() => fold([...prefix(8), event(9,'cancelRequested')]), /AFTER_TERMINAL/)
})

test('cancellation at every prefix closes admission and drains uncertain work', () => {
  for (let i=0; i<8; i++) {
    const events = [...prefix(i), event(i+1, 'cancelRequested')]
    const result = fold(events)
    assert.equal(result.cancelRequested, true)
    assert.throws(() => fold([...events, { ...prefix(1)[0], sequence:i+2 }]), /CANCELLED/)
    for (const c of result.checkpoints.filter(c => c.state.phase === 'uncertain')) {
      assert.throws(() => fold([...events,event(i+2,'cancelled')]), /UNRESOLVED/)
      const claim = events.findLast(e => e.kind === 'claimed' && e.delivery.effect === c.state.effect)
      events.push(event(events.length+1, 'succeeded', {delivery:claim.delivery,payload:example.input}))
    }
    events.push(event(events.length+1, 'cancelled'))
    assert.equal(fold(events).terminal.kind, 'cancelled')
  }
})

test('wire outcomes and redacted metadata are closed', () => {
  for (const classification of ['declared','refused','transient','invalidOutput','permanent']) {
    const events = prefix(5)
    Object.assign(events[4], {kind:'failed',classification,code:'unavailable'})
    events.push(event(6,'terminated',{payload:example.input}))
    assert.equal(fold(events).occurrences[0].classification,classification)
  }
  for (const bad of [{usage:{inputUnits:-1,outputUnits:2}}, {secret:'x'}, {payload:'inline'}]) {
    const events = prefix(5)
    Object.assign(events[4],bad)
    assert.throws(() => fold(events), /INVALID_HISTORY/)
  }
})

test('64 nested occurrences complete in reverse order, with independent restarts', () => {
  const events = []
  const deliveries = Array.from({length:64}, (_,i) => ({
    ...example.events[0].delivery, itemPath:[Math.floor(i/8),i%8], effect:'e'+i, delivery:'d'+i
  }))
  for (const delivery of deliveries) events.push(event(events.length+1,'claimed',{delivery}))
  for (const delivery of deliveries.toReversed()) {
    events.push(event(events.length+1,'succeeded',{delivery,payload:example.input}))
  }
  for (let i=0;i<=events.length;i++) {
    const result = fold(JSON.parse(JSON.stringify(events.slice(0,i))))
    assert.equal(result.checkpoints.filter(c => c.state.phase === 'completed').length,Math.max(0,i-64))
    assert.deepEqual(result.occurrences.map(e => e.delivery.itemPath),deliveries.slice(0,i).map(d => d.itemPath))
  }
})
