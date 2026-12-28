import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { coffee, fixture } from '../tools/advanced-example.mjs'
import { advancedReplay } from '../tools/advanced.mjs'
import { appendReceipt, replayHistory } from '../tools/history.mjs'
import { auditMigrations, checkMigration, migrate } from '../tools/migrate.mjs'
import { plans, vectors } from '../tools/migration-example.mjs'
import { deps, order } from '../tools/orders-example.mjs'
import { compilePlan, digest } from '../tools/plan.mjs'
import { planExample } from '../tools/plan-example.mjs'
import { readWorkflow } from '../tools/workflow.mjs'

const committed = JSON.parse(readFileSync(new URL('../conformance/migrations.json', import.meta.url)))
const locked = deps()
const { sources } = locked
const deployment = digest('new deployment')
const bytes = payloads => new Map(Object.entries(payloads).map(([key, text]) => [key, Buffer.from(text)]))
const check = (run, from, to, options) =>
  checkMigration(run.history, run.admission, from, to, { payloads: run.payloads, sources, ...options })
const move = (run, { proof, digest }) => ({ payloads: run.payloads,
  ...migrate(run.history, run.admission, { to: proof.to, deployment, proof: digest }) })

test('the committed vectors match the generator', () => assert.deepEqual(vectors(), committed))

test('an allowed run replays under the new plan and not under the old one', () => {
  for (const { name, from, to, plan = committed.plans[to], resources = {}, history, admission, payloads, expected } of committed.cases) {
    if (!expected.allowed) continue
    const run = { history, admission, payloads: bytes(payloads) }
    const before = structuredClone(history)
    const moved = move(run, expected)
    assert.deepEqual(history, before)
    const example = from.startsWith('advanced') ? planExample().sources : sources
    const read = (bundle, more = {}) => advancedReplay(bundle, new Map([...example, ...bytes(more)]))(moved.history, moved.admission, moved.payloads)
    const { status, outstanding } = read(plan, resources)
    assert.deepEqual([status, outstanding.map(o => o.effect).sort()], ['pending', expected.proof.open], name)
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

test('the calls of a step cover every field of a request except the name of the slot', () => {
  const { plan, revision } = committed.plans['parallel start']
  const run = { ...committed.cases.find(vector => vector.name === 'parallel other-name') }
  run.payloads = bytes(run.payloads)
  // A member has its position among the sorted names, and its effect ID
  // follows from the header of the record.
  const { history } = run
  assert.equal(history.revision, revision)
  assert.deepEqual(Object.keys(plan.nodes.find(node => node.id === 'go').parallel).sort().map((branch, i) =>
    digest([history.execution, history.revision, 'go', [i]])), history.events.map(event => event.delivery.effect))
  const moved = edit => {
    const steps = structuredClone(plan)
    edit(steps.nodes.find(node => node.id === 'go'))
    return { plan: steps, revision: digest(steps) }
  }
  const verdict = to => check(run, committed.plans['parallel start'], to).divergence?.reason ?? 'allowed'
  // Another name of the slot is no difference. Every other field is one.
  assert.equal(verdict(moved(node => { for (const member of Object.values(node.parallel)) member.slot = 'other' })), 'allowed')
  assert.equal(verdict(moved(node => { node.parallel = { a: node.parallel.a, c: node.parallel.b } })), 'CALLS_CHANGED')
  assert.equal(verdict(moved(node => { node.parallel.b.operation = { ...node.parallel.b.operation, permissions: ['other'] } })), 'CALLS_CHANGED')
  assert.equal(verdict(moved(node => { node.parallel.b.reconcile = node.parallel.b.operation })), 'CALLS_CHANGED')
  assert.equal(verdict(moved(node => { node.parallel.b.input = { value: { order: 'A1', amount: 31 } } })), 'CALLS_CHANGED')
  // The input is the value that was sent, whatever binding builds it.
  assert.equal(verdict(moved(node => { node.parallel.b.input = { value: order } })), 'allowed')
  // Without a claim none of them is a difference.
  const due = { ...committed.cases.find(vector => vector.name === 'parallel-due other-name') }
  due.payloads = bytes(due.payloads)
  assert.equal(check(due, committed.plans['parallel start'], moved(node => { node.parallel.b.input = { value: { order: 'A1', amount: 31 } } })).allowed, true)
})

test('two plans that differ only in the name of a parallel member', () => {
  const [from, to] = ['parallel start', 'parallel other-name'].map(name => committed.plans[name].plan)
  const renamed = structuredClone(to)
  const node = renamed.nodes.find(node => node.id === 'go')
  assert.deepEqual(Object.keys(node.parallel), ['a', 'c'])
  node.parallel = { a: node.parallel.a, b: node.parallel.c }
  assert.deepEqual(renamed, from)
  assert.deepEqual(committed.plans['parallel-due start'], committed.plans['parallel start'])
  const expected = name => committed.cases.find(vector => vector.name === name).expected
  // With a claim the name is part of what was sent. Without one the step is
  // only a position.
  assert.deepEqual(expected('parallel other-name').divergence, { step: 'go', itemPath: [], reason: 'CALLS_CHANGED' })
  assert.equal(expected('parallel-due other-name').allowed, true)
  assert.deepEqual(expected('parallel-due other-name').proof.transitions, [])
})

test('a claim that only the new plan refuses is found at its step', () => {
  const vector = name => committed.cases.find(vector => vector.name === name)
  // The journal of the new plan refuses the last claim of each record.
  for (const name of ['claim-after-error require-all', 'claim below a failure to 1.1.0']) {
    const { from, to, history, admission, payloads } = vector(name)
    assert.equal(history.events.at(-1).kind, 'claimed', name)
    assert.doesNotThrow(() => replayHistory(history, admission, committed.plans[from].plan), name)
    const moved = migrate(history, admission, { to: committed.plans[to].revision, deployment, proof: digest('none') })
    assert.throws(() => replayHistory(moved.history, moved.admission, committed.plans[to].plan), { message: 'JOIN_STOPPED' }, name)
  }
  // With another join the difference is the join, at the step of the join
  // and not at the first step of the run.
  const other = vector('claim-after-error require-all')
  assert.equal(other.history.events[0].delivery.step, 'notify')
  assert.deepEqual(other.expected, { allowed: false, divergence: { step: 'go', itemPath: [], reason: 'JOIN_CHANGED' } })
  // With the same join and the same calls it is the code of the journal.
  const same = vector('claim below a failure to 1.1.0')
  const join = name => committed.plans[name].plan.nodes.find(node => node.id === 'review').map.join
  assert.deepEqual([same.from, same.to].map(join), ['requireAll', 'requireAll'])
  assert.deepEqual(same.expected, { allowed: false, divergence: { step: 'review', itemPath: [], reason: 'JOIN_STOPPED' } })
  // An earlier difference comes first, and so does another step in place
  // of the join.
  const run = { ...other, payloads: bytes(other.payloads) }
  const changed = edit => {
    const plan = structuredClone(committed.plans[other.to].plan)
    edit(Object.fromEntries(plan.nodes.map(node => [node.id, node])))
    return { plan, revision: digest(plan) }
  }
  const verdict = to => check(run, committed.plans[other.from], to).divergence
  assert.deepEqual(verdict(changed(nodes => { nodes.notify.input = { value: { order: 'A1', amount: 31 } } })),
    { step: 'notify', itemPath: [], reason: 'CALLS_CHANGED' })
  assert.deepEqual(verdict(changed(nodes => { nodes.go.parallel.b.input = { value: { order: 'A1', amount: 31 } } })),
    { step: 'go', itemPath: [], reason: 'JOIN_CHANGED' })
  assert.deepEqual(verdict(changed(nodes => { nodes.notify.success = 'end' })), { step: 'go', itemPath: [], reason: 'PATH_CHANGED' })
})

test('an audit repeats every check and finds a move without a valid proof', () => {
  const { from, to, history, admission, payloads } = committed.moved
  const plans = new Map([from, to].map(name => [committed.plans[name].revision, committed.plans[name]]))
  const audit = record => auditMigrations(record, admission, { payloads: bytes(payloads), plans, sources: () => sources })
  audit(history)
  const altered = structuredClone(history)
  altered.events.find(event => event.kind === 'migrated').proof = digest('other')
  assert.throws(() => audit(altered), /INVALID_PROOF 5/)
  // The event may not be placed at another point of the record either.
  const shifted = structuredClone(history)
  const [event] = shifted.events.splice(4, 1)
  shifted.events.splice(1, 0, event)
  shifted.events.forEach((e, i) => { e.sequence = i + 1 })
  assert.throws(() => audit(shifted), /INVALID_PROOF 2/)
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
