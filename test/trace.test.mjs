import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { coffee, fixture, replay, traceVectors } from '../tools/advanced-example.mjs'
import { replayHistory } from '../tools/history.mjs'
import { renderTrace, trace } from '../tools/trace.mjs'
import { advancedReplay } from '../tools/advanced.mjs'
import { planExample } from '../tools/plan-example.mjs'

const read = path => JSON.parse(readFileSync(new URL('../conformance/' + path, import.meta.url)))
const vectors = read('traces.json')
const released = read('advanced.json')
const { fold:shop } = coffee(0)
const folds = { readOrder:advancedReplay(vectors.recorded.readOrder.plan,planExample().sources) }
const open = ({ history, payloads }) => {
  const { events, ...admission } = history
  return [history, admission, new Map(Object.entries(payloads).map(([k,v]) => [k,Buffer.from(v)]))]
}

test('traces of released and recorded runs match the vectors', () => {
  assert.deepEqual(traceVectors(), vectors)
  assert.deepEqual(Object.keys(vectors.advanced), Object.keys(released))
  for (const [name, { entries, text }] of Object.entries(vectors.advanced)) {
    const run = open(released[name])
    assert.deepEqual(trace(replay, ...run), entries)
    assert.equal(renderTrace(entries), text)
  }
})

test('values stay out of a trace unless requested', () => {
  const run = open(released.mixed)
  assert.ok(trace(replay, ...run).every(entry => entry.reads.every(r => !Object.hasOwn(r,'value'))))
  const route = trace(replay, ...run, { values:true }).find(entry => entry.step === 'route')
  assert.deepEqual(route.reads.map(r => [r.pointer, r.value]), [['/input/confirm', true]])
})

test('recorded transitions change neither the result nor any prefix', () => {
  for (const [name, run] of Object.entries(vectors.recorded)) {
    const fold = folds[name] ?? shop
    const [history, admission, payloads] = open(run)
    assert.deepEqual(fold(history, admission, payloads), run.expected)
    const plain = { ...history, events:history.events.filter(e => e.kind !== 'transition')
      .map((e,i) => ({ ...e, sequence:i + 1 })) }
    assert.deepEqual(fold(plain, admission, payloads), run.expected)
    assert.equal(trace(fold, plain, admission, payloads).length,
      history.events.filter(e => e.kind === 'transition').length)
    for (let i = 0; i <= history.events.length; i++)
      fold({ ...history, events:history.events.slice(0,i) }, admission, payloads)
  }
})

function edit(run, change) {
  const [history, ...rest] = open(structuredClone(run))
  change(history.events)
  history.events.forEach((e,i) => { e.sequence = i + 1 })
  return () => shop(history, ...rest)
}

test('reject altered, missing and misplaced transitions', () => {
  const run = vectors.recorded.receiptFailed
  for (const { id, index, set, remove, error } of vectors.rejections) {
    assert.equal(run.history.events[index].kind, 'transition', id)
    assert.throws(edit(run, events => remove ? events.splice(index,1) : Object.assign(events[index],set)),
      { message:error }, id)
  }
  assert.throws(edit(run, events => events.splice(3,0,{ ...events[2] })), /TRANSITION_MISMATCH/)
  assert.throws(edit(run, events => events.splice(1,0,{ ...events[2] })), /TRANSITION_MISMATCH/)
  // Recording may begin late or stop early.
  const { events } = run.history
  const at = events.flatMap((e,i) => e.kind === 'transition' ? [i] : [])
  edit(run, list => list.splice(at[0],1))()
  edit(run, list => list.splice(at.at(-1),1))()
})

test('transitions need history 1.1.0 and stop at cancellation', () => {
  const [history, admission] = open(vectors.recorded.declined)
  assert.throws(() => replayHistory({ ...history, schemaVersion:'1.0.0' }, admission), /INVALID_HISTORY/)
  const f = fixture({ title:'batch', requirements:[], confirm:true }, undefined, undefined, { record:true })
  f.claim()
  f.append({ kind:'cancelRequested' })
  assert.equal(f.read().status, 'cancelling')
  const { sequence, ...late } = f.history.events[0]
  assert.equal(late.kind, 'transition')
  assert.throws(() => f.append(late), /CANCELLED/)
})

test('a cancellation request overtakes every edge that no event has followed', () => {
  for (const [name, run] of Object.entries(vectors.overtaken)) {
    const [history, ...rest] = open(run)
    const text = events => renderTrace(trace(replay, { ...history, events }, ...rest))
    assert.equal(text(history.events.slice(0,-2)), run.before, name)
    assert.equal(text(history.events), run.trace.text, name)
    assert.ok(run.before.startsWith(run.trace.text) && run.before !== run.trace.text, name)
  }
})

test('cancellation can overtake a computed ending with and without recording', () => {
  for (const record of [false, true]) {
    const f = coffee(1, record)
    assert.equal(f.read().status, 'terminated')
    f.append({ kind:'cancelRequested' })
    assert.equal(f.read().status, 'cancelling')
    f.append({ kind:'cancelled' })
    assert.equal(f.read().status, 'cancelled')
  }
})
