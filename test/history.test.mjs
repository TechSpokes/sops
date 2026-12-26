import test from 'node:test'
import assert from 'node:assert/strict'
import { replayHistory } from '../tools/history.mjs'

const pin = n => 'sha256-' + String(n).repeat(64)
const admission = { execution: 'run', revision: pin(1), deployment: pin(2), input: pin(3) }
function fixture() {
  const { execution, revision } = admission
  const delivery = i => ({ schemaVersion:'1.0.0', execution, revision, step:'work', itemPath:[0,i],
    effect:'effect-' + i, attempt:1, delivery:'delivery-' + i })
  return { schemaVersion:'1.0.0', ...admission, events:[
    { sequence:1, kind:'claimed', delivery:delivery(0) },
    { sequence:2, kind:'claimed', delivery:delivery(1) },
    { sequence:3, kind:'succeeded', delivery:delivery(1), payload:pin(4) },
    { sequence:4, kind:'uncertain', delivery:delivery(0) },
    { sequence:5, kind:'failed', classification:'declared', code:'unavailable', delivery:delivery(0), payload:pin(5) }
  ] }
}

test('replay every prefix, preserving source identity and late confirmation', () => {
  const expected = [[],['claimed'],['claimed','claimed'],['claimed','succeeded'],
    ['uncertain','succeeded'],['failed','succeeded']]
  for (const [i, states] of expected.entries()) {
    const history = fixture()
    history.events.length = i
    const state = replayHistory(JSON.parse(JSON.stringify(history)), admission)
    assert.equal(state.version, i)
    assert.deepEqual(state.occurrences.map(e => e.kind), states)
    assert.equal(Object.hasOwn(state, 'dispatch'), false)
  }
})

test('reject identity drift, duplicate claims, reordered events and conflicting outcomes', () => {
  for (const field of Object.keys(admission)) {
    assert.throws(() => replayHistory(fixture(), { ...admission, [field]:pin(6) }), /ADMISSION_MISMATCH/)
  }
  for (const change of [{attempt:2}, {execution:'other'}, {revision:pin(6)}, {step:'other'},
    {itemPath:[1,0]}, {effect:'wrong'}, {delivery:'wrong'}]) {
    const h = fixture()
    Object.assign(h.events[2].delivery, change)
    assert.throws(() => replayHistory(h, admission), /WRONG_/)
  }
  const h = fixture()
  h.events.reverse()
  assert.throws(() => replayHistory(h, admission), /OUT_OF_ORDER/)
  h.events.reverse()
  h.events.push({ ...h.events[2], sequence:6, payload:pin(7) })
  assert.throws(() => replayHistory(h, admission), /ALREADY_SETTLED/)
  h.events[1].delivery.effect = h.events[0].delivery.effect
  assert.throws(() => replayHistory(h, admission), /DUPLICATE_CLAIM/)
})
