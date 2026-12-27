import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { coffee, fixture } from '../tools/advanced-example.mjs'
import { advancedReplay } from '../tools/advanced.mjs'
import { appendReceipt, replayHistory } from '../tools/history.mjs'
import { checkMigration, migrate } from '../tools/migrate.mjs'
import { plans, variants, vectors } from '../tools/migration-example.mjs'
import { deps, document, order } from '../tools/orders-example.mjs'
import { compilePlan, digest } from '../tools/plan.mjs'
import { planExample } from '../tools/plan-example.mjs'
import { readWorkflow } from '../tools/workflow.mjs'

const committed = JSON.parse(readFileSync(new URL('../conformance/migrations.json', import.meta.url)))
const locked = deps()
const { sources } = locked
const deployment = digest('new deployment')
const bytes = payloads => new Map(Object.entries(payloads).map(([key, text]) => [key, Buffer.from(text)]))
const build = steps => compilePlan(JSON.stringify(document(steps)), locked)
const check = (run, from, to, options) =>
  checkMigration(run.history, run.admission, from, to, { payloads: run.payloads, sources, ...options })
const move = (run, { proof, digest }) => ({ payloads: run.payloads,
  ...migrate(run.history, run.admission, { to: proof.to, deployment, proof: digest }) })

test('the committed vectors match the generator', () => assert.deepEqual(vectors(), committed))

test('an allowed run replays under the new plan and not under the old one', () => {
  for (const { name, from, to, history, admission, payloads, expected } of committed.cases) {
    if (!expected.allowed) continue
    const run = { history, admission, payloads: bytes(payloads) }
    const before = structuredClone(history)
    const moved = move(run, expected)
    assert.deepEqual(history, before)
    const read = plan => advancedReplay(plan, sources)(moved.history, moved.admission, moved.payloads)
    const { status, outstanding } = read(committed.plans[to])
    assert.deepEqual([status, outstanding.map(o => o.effect)], ['pending', expected.proof.open], name)
    assert.throws(() => read(committed.plans[from]), /WRONG_PLAN/)
    assert.equal(digest(expected.proof), expected.digest)
  }
})

test('the verdict does not depend on recorded transitions', () => {
  for (const { name, expected } of committed.cases.filter(c => c.name.endsWith(' recorded'))) {
    const plain = committed.cases.find(c => c.name + ' recorded' === name).expected
    const { version, ...proof } = expected.proof ?? {}
    const { version: other, ...same } = plain.proof ?? {}
    assert.deepEqual([expected.allowed, expected.divergence, proof], [plain.allowed, plain.divergence, same], name)
  }
})

test('a finished migrated run keeps its identity and effect IDs', () => {
  const { to, history, admission, payloads, expected } = committed.moved
  assert.deepEqual(advancedReplay(committed.plans[to], sources)(history, admission, bytes(payloads)), expected)
  for (const { delivery } of history.events) if (delivery) {
    assert.equal(delivery.revision, history.revision)
    assert.equal(delivery.effect, digest([history.execution, history.revision, delivery.step, delivery.itemPath]))
  }
  // The trusted admission names the plan in force.
  const { current, ...original } = admission
  const replay = trusted => () => replayHistory(history, trusted)
  assert.throws(replay(original), /ADMISSION_MISMATCH current/)
  assert.throws(replay({ ...admission, current: { ...current, deployment: digest('x') } }), /ADMISSION_MISMATCH current/)
  const forged = structuredClone(history)
  forged.events.find(event => event.kind === 'migrated').from = digest('x')
  assert.throws(() => replayHistory(forged, admission), /WRONG_MIGRATION/)
})

test('a run can move more than once and take a receipt in between', () => {
  const compiled = plans()
  const f = fixture(order, compiled.first, digest('old'), { sources })
  f.settle(f.claim(), { ticket: 'T1' })
  const delivery = f.claim()
  const one = move(f, check(f, compiled.first, compiled['step-added-after']))
  const second = check(one, compiled['step-added-after'], compiled['route-case-added'])
  assert.equal(second.allowed, true)
  const two = move(one, second)
  assert.equal(two.admission.revision, compiled.first.revision)
  assert.equal(two.admission.current.revision, compiled['route-case-added'].revision)
  const receipt = { delivery, payload: f.store({ receipt: 'R1' }), kind: 'succeeded' }
  const { changed, history } = appendReceipt(two.history, two.admission, receipt, compiled['route-case-added'].plan)
  assert.ok(changed)
  assert.equal(advancedReplay(compiled['route-case-added'], sources)(history, two.admission, two.payloads).status, 'returned')
})

test('a change that an open call cannot see is allowed, any other is not', () => {
  const unavailable = variants.first.unavailable
  const parallel = (maxConcurrency, join, b) => build({
    go: { parallel: { a: { call: 'desk', input: { from: '/input' } }, b }, join, maxConcurrency, success: 'end', fault: 'unavailable' },
    end: { return: { value: { receipt: 'done' } } }, unavailable })
  const desk = { call: 'desk', input: { from: '/input' } }
  const from = parallel(2, 'requireAll', desk)
  const f = fixture(order, from, digest('old'), { sources })
  f.claim()
  f.claim()
  assert.equal(check(f, from, parallel(3, 'requireAll', desk)).allowed, true)
  assert.equal(check(f, from, parallel(1, 'requireAll', desk)).divergence.reason, 'INVALID_CLAIM')
  assert.equal(check(f, from, parallel(2, 'collect', desk)).divergence.reason, 'CALLS_CHANGED')
  assert.equal(check(f, from, parallel(2, 'requireAll', { ...desk, input: { value: { order: 'B', amount: 1 } } })).divergence.reason, 'CALLS_CHANGED')
})

test('the contract of the caller and of an open call must stay', () => {
  const compiled = plans()
  const f = fixture(order, compiled.first, digest('old'), { sources })
  f.claim()
  const doc = document(variants.first)
  doc.provides.permissions = ['other']
  assert.equal(check(f, compiled.first, compilePlan(JSON.stringify(doc), locked)).divergence.reason, 'CONTRACT_CHANGED')

  // The same schema name with other content in the new lock.
  const entry = locked.lock.resources.find(resource => sources.get(resource.retrieval).includes('orders/notice/1'))
  function relock(edit) {
    const file = JSON.parse(sources.get(entry.retrieval))
    edit(file.$defs)
    const data = Buffer.from(JSON.stringify(file))
    const lock = structuredClone(locked.lock)
    lock.resources.find(({ id }) => id === entry.id).integrity = 'sha256-' + createHash('sha256').update(data).digest('hex')
    const newSources = new Map([...sources, [entry.retrieval, data]])
    const plan = compilePlan(JSON.stringify(document(variants.first)), { ...locked, lock, sources: newSources })
    return check(f, compiled.first, plan, { newSources })
  }
  assert.deepEqual(relock(defs => { defs.notice.properties.ticket = { type: 'integer' } }).divergence,
    { step: 'notify', itemPath: [], reason: 'CONTRACT_CHANGED' })
  assert.equal(relock(defs => { defs.receipt.description = 'Not used by the open call' }).allowed, true)
})

test('a 1.0.0 run continues as history 1.1.0', () => {
  const example = planExample()
  const text = readFileSync(new URL('../examples/workflows/coffee-shop.yaml', import.meta.url), 'utf8')
  const f = fixture({ order: 'A' }, compilePlan(text, example))
  f.settle(f.claim(), {})
  f.claim()
  const doc = readWorkflow(text)
  // Drop the last call. The run has not reached it.
  const last = Object.entries(doc.steps).findLast(([, step]) => step.call)
  for (const step of Object.values(doc.steps)) if (step.success === last[0]) step.success = last[1].success
  delete doc.steps[last[0]]
  for (const slot of Object.keys(doc.requires)) if (!Object.values(doc.steps).some(step => step.call === slot)) delete doc.requires[slot]
  const from = compilePlan(text, example)
  const to = compilePlan(JSON.stringify(doc), example)
  const verdict = check(f, from, to, { sources: example.sources })
  assert.equal(verdict.allowed, true, JSON.stringify(verdict.divergence))
  const moved = move(f, verdict)
  assert.deepEqual(moved.history.events.slice(0, -1), f.history.events)
  assert.equal(moved.history.schemaVersion, '1.1.0')
  assert.equal(advancedReplay(to, example.sources)(moved.history, moved.admission, moved.payloads).status, 'pending')
})
