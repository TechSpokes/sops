import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resume, validateCheckpoint } from '../tools/checkpoint.mjs'
import { beginPublication } from '../tools/recovery-boundaries.mjs'

const load = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url)))
const vectors = load('conformance/transitions.json').cases.filter(c => c.plan.kind === 'write')
const header = { schemaVersion: '1.0.0', run: { execution: 'run', revision: load('examples/plans/repeated-review.json').revision },
  instance: { step: 'review', itemPath: [1,2] } }
const restart = x => JSON.parse(JSON.stringify(x))
const send = (state,event,bytes) => resume(restart({ ...header,state }),
  restart({ ...header, event, expectedVersion: state.version }), bytes)

for (const { id, prior, event, expected } of vectors) {
  test('resume write vector ' + id, () => {
    if (expected.errors.length) return assert.throws(() => send(prior,event), { message: expected.errors[0] })
    const { checkpoint, effects } = send(prior,event)
    assert.deepEqual(checkpoint.state, expected.state)
    assert.deepEqual(effects, expected.effects.map(e => ({ ...e, schemaVersion: '1.0.0',
      revision: header.run.revision, ...header.instance })))
  })
}

test('retries reject stale receipts, reordered snapshots and crossed item paths', () => {
  const state = vectors.find(v => v.id === 'retry').expected.state
  const event = { execution: 'run', effect: 'send', kind: 'confirmed', attempt: 2, delivery: 'b', receipt: 'ok' }
  assert.throws(() => send(state,{ ...event, attempt:1, delivery:'a' }), /STALE_OBSERVATION/)
  const done = send(state,event).checkpoint.state
  assert.deepEqual(send(done,event), { checkpoint: { ...header, state: done }, effects: [] })
  const msg = { ...header, expectedVersion: state.version, event }
  for (const patch of [{ run:{ ...header.run, revision:'other' } },
    { instance:{ ...header.instance, itemPath:[2,1] } }, { expectedVersion:0 }]) {
    assert.throws(() => resume({ ...header,state },{ ...msg,...patch }), /WRONG_INSTANCE|VERSION_CONFLICT/)
  }
  assert.throws(() => validateCheckpoint({ ...header,state:{ ...state, deliveries:['b'] } }), /INVALID_WRITE/)
})

test('100 successive restarts never permit an old approval or changed artifact', () => {
  let state = beginPublication('run','report')
  for (let revision=1; revision<=100; revision++) {
    const bytes = Buffer.from('report-' + revision)
    const apply = (data, content) => {
      state = send(state, { execution:'run', artifact:'report', ...data }, content).checkpoint.state
    }
    const previous = state.published
    apply({ kind:'stage', revision }, bytes)
    const candidate = state.candidate
    const approval = 'approval-' + revision
    const approve = { kind:'approve', actor:'reviewer', candidate, approval }
    if (previous) assert.throws(() => apply({ ...approve, candidate:{ revision: previous.revision, digest: previous.digest } }), /STALE_CANDIDATE/)
    apply(approve)
    const publish = { kind:'publish', candidate, approval }
    assert.throws(() => apply(publish,Buffer.from('changed')), /CONTENT_CHANGED/)
    assert.deepEqual(state.published, previous)
    apply(publish,bytes)
    assert.equal(state.published.revision, revision)
  }
})
