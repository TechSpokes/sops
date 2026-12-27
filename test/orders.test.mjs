import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fixture } from '../tools/advanced-example.mjs'
import { advancedReplay, payloadValidator } from '../tools/advanced.mjs'
import { contract, evaluateCheck, published } from '../tools/checks.mjs'
import { hostTree } from '../tools/children-example.mjs'
import { childAdmission, childOutcome, childRuns } from '../tools/children.mjs'
import { childExecution, replayHistory } from '../tools/history.mjs'
import { checkVectors, childVectors, deps, document, documents, order, withOperation as changed, writeVectors } from '../tools/orders-example.mjs'
import { catalogDigest, compile, compilePlan, digest } from '../tools/plan.mjs'
import { afterNotStarted } from '../tools/reconcile.mjs'

const load = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url)))
const [checks, writes, children] = ['checks', 'writes', 'children'].map(name => load('conformance/' + name + '.json'))
const locked = deps()
const build = (steps, dependencies = locked) => compilePlan(JSON.stringify(document(steps)), dependencies)
const bytes = payloads => new Map(Object.entries(payloads).map(([key, text]) => [key, Buffer.from(text)]))
const admissionOf = ({ history: { events, schemaVersion, ...admission } }) => admission
const replay = (bundle, run) => advancedReplay(bundle, locked.sources)(run.history, admissionOf(run), bytes(run.payloads))
const withOperation = (operation, set) => changed(locked, { operation, set })

test('the committed vectors match the generator', () => {
  assert.deepEqual(checkVectors(), checks)
  assert.deepEqual(writeVectors(), writes)
  assert.deepEqual(childVectors(), children)
})

test('every check has true and false results and rejects other types', () => {
  const valid = payloadValidator(locked.lock, locked.sources)
  const operations = new Map(contract.map(op => [op.operation, op]))
  for (const { operation, input, output } of checks.results) {
    assert.ok(valid(operations.get(operation).input, input))
    assert.deepEqual(evaluateCheck(operations.get(operation), input), output)
  }
  for (const { operation, input } of checks.invalidInputs) assert.equal(valid(operations.get(operation).input, input), false, JSON.stringify(input))
  for (const name of operations.keys()) {
    const results = checks.results.filter(r => r.operation === name).map(r => r.output.result)
    assert.deepEqual([...new Set(results)].sort(), [false, true], name)
    assert.ok(checks.invalidInputs.some(r => r.operation === name), name)
  }
})

test('checks leave no delivery in a history and cannot be claimed', () => {
  const calls = { equality: 0, mixed: 1, several: 2 }
  for (const { plan, history, payloads, expected } of Object.values(checks.runs)) {
    assert.deepEqual(replay(checks.plans[plan], { history, payloads }), expected)
    assert.equal(history.events.filter(e => e.kind === 'claimed').length, calls[plan])
  }
  const f = fixture(order, checks.plans.mixed, digest('x'), { sources: locked.sources })
  const [request] = f.read().ready
  assert.equal(request.branch, 'b')
  const effect = digest([f.admission.execution, f.admission.revision, 'go', [0]])
  assert.throws(() => f.claim({ ...request, itemPath: [0], effect }), /INVALID_CLAIM/)
})

test('a map of checks keeps the order of the items and needs no concurrency', () => {
  const bundle = build({ go: { call: 'stringEquals', map: { item: contract.find(op => op.operation === 'stringEquals').input, join: 'requireAll', maxConcurrency: 1 },
    input: { value: [{ value: 'a', than: 'a' }, { value: 'a', than: 'b' }] }, success: 'last' },
  last: { decide: { from: '/steps/go/output/1/result' }, then: 'yes', else: 'no' },
  yes: { return: { value: { receipt: 'yes' } } }, no: { return: { value: { receipt: 'no' } } } })
  assert.deepEqual(fixture(order, bundle, digest('x'), { sources: locked.sources }).read().value, { receipt: 'no' })
})

test('only the published operations and schemas can be pure', () => {
  assert.throws(() => build(documents.charge, withOperation('notify', { effects: 'pure' })), /INVALID_CATALOG|UNKNOWN_PURE_OPERATION notify/)
  assert.throws(() => build(documents.equality, withOperation('stringEquals', { permissions: ['other'] })), /UNKNOWN_PURE_OPERATION/)
  const doc = document(documents.charge)
  doc.provides.effects = 'pure'
  assert.throws(() => compilePlan(JSON.stringify(doc), locked), /INVALID_WORKFLOW/)
  // An engine makes the same check on the plan alone.
  const { plan } = structuredClone(checks.plans.equality)
  plan.lock.resources.find(entry => entry.id === published.entry.id).integrity = digest('other')
  assert.throws(() => advancedReplay({ plan, revision: digest(plan) }, locked.sources), /UNKNOWN_PURE_OPERATION|INTEGRITY_MISMATCH/)
})

test('a contract with a wrong key or status operation is refused', () => {
  const refuse = (change, pattern) => assert.throws(() => build(documents.charge, withOperation('charge', change)), pattern)
  refuse({ businessKey: '/amount' }, /INVALID_BUSINESS_KEY \/requires\/payments/)
  refuse({ businessKey: '/missing' }, /INVALID_BUSINESS_KEY/)
  refuse({ businessKey: 'order' }, /INVALID_CATALOG/)
  refuse({ businessKey: undefined }, /INVALID_CATALOG/)
  refuse({ effects: 'read' }, /INVALID_CATALOG/)
  refuse({ reconcile: 'charge' }, /INVALID_RECONCILE/)
  refuse({ reconcile: 'other' }, /INVALID_RECONCILE/)
  assert.throws(() => build(documents.charge, withOperation('chargeStatus', { input: { $ref: 'https://schemas.example.org/orders/receipt/1' } })),
    /INVALID_RECONCILE \/requires\/payments/)
  // Earlier workflow versions keep the earlier operation format.
  const doc = { ...document(documents.charge), schemaVersion: '1.1.0' }
  delete doc.provides.businessKey
  assert.throws(() => compile(JSON.stringify(doc), locked), /INVALID_WORKFLOW|INVALID_CATALOG/)
})

test('an empty business key ends the run before anything is sent', () => {
  const keyed = withOperation('notify', { input: { $ref: 'https://schemas.example.org/orders/receipt/1' }, businessKey: '/receipt' })
  const start = key => fixture(order, build({ go: { call: 'desk', input: { object: { receipt: { value: key } } }, success: 'end' },
    end: documents.charge.end }, keyed), digest('x'), { sources: locked.sources }).read()
  assert.equal(start('A1').ready[0].businessKey, 'A1')
  assert.deepEqual(start('').value, { fault: 'evaluation', step: 'go', code: 'INVALID_BUSINESS_KEY' })
})

test('runs with a settled effect replay, and altered evidence is rejected', () => {
  for (const [name, run] of Object.entries(writes.runs)) assert.deepEqual(replay(writes.plan, run), run.expected, name)
  const { expected, ...open } = writes.open.unknown
  const { status, ready, outstanding } = replay(writes.plan, open)
  assert.deepEqual([status, ready, outstanding.map(o => o.effect)], [expected.status, [], expected.outstanding.map(o => o.effect)])
  for (const [name, { error, ...run }] of Object.entries(writes.forged)) assert.throws(() => replay(writes.plan, run), { message: error }, name)
})

test('a retry policy never permits an attempt on an uncertain effect', () => {
  const run = structuredClone(writes.open.unknown)
  const { delivery } = run.history.events[0]
  run.history.events.push({ sequence: 3, kind: 'claimed', delivery: { ...delivery, attempt: 2, delivery: 'again' } })
  assert.throws(() => replay(writes.plan, run), /DUPLICATE_CLAIM/)
  const { policy } = writes.retry
  assert.equal(afterNotStarted({ maxAttempts: 999, backoff: { initialMs: 0, factor: 10, maxMs: 5 }, deadlineMs: 9 }, { attempt: 400, elapsedMs: 0 }).delayMs, 0)
  for (const { attempt, elapsedMs, expected } of writes.retry.cases) assert.deepEqual(afterNotStarted(policy, { attempt, elapsedMs }), expected)
})

const byRevision = new Map(Object.values(children.plans).map(bundle => [bundle.revision, bundle]))
test('a start that was ruled out cannot create a child later', () => {
  const tree = hostTree(children.plans.parent, { order: 'A1', amount: 300 }, { workflows: { review: children.plans.child }, sources: locked.sources })
  const first = tree.parent.claim()
  tree.parent.append({ kind: 'uncertain', delivery: first })
  assert.equal(tree.lookup(first), false)
  assert.throws(() => tree.start(first), /LATE_START/)
  assert.equal(tree.start(tree.parent.claim(undefined, 2)).read().status, 'pending')
})

test('parent and child replay on their own and name each other', () => {
  for (const [name, { parent, children: runs }] of Object.entries(children.runs)) {
    assert.deepEqual(replay(children.plans.parent, parent), parent.expected, name)
    assert.deepEqual(childRuns(parent.history).map(run => run.execution), runs.map(run => run.history.execution), name)
    for (const run of runs) {
      assert.deepEqual(replay(byRevision.get(run.history.revision), run), run.expected, name)
      const { effect, step, itemPath } = run.history.parent
      assert.equal(run.history.execution, childExecution(effect))
      assert.deepEqual({ step, itemPath }, { step: 'review', itemPath: [] })
    }
  }
  const waiting = children.open.waiting
  assert.equal(replay(children.plans.parent, waiting.parent).status, 'pending')
  assert.equal(replay(children.plans.child, waiting.children[0]).outstanding[0].step, 'ask')
})

test('a forged link is rejected', () => {
  const [run] = structuredClone(children.runs.returned.children)
  for (const change of [{ effect: digest('other') }, { step: 'charge' }, { execution: 'order-A2' }]) {
    const forged = structuredClone(run)
    Object.assign(forged.history.parent, change)
    assert.throws(() => replay(children.plans.child, forged), /WRONG_CHILD/)
  }
  const { parent, ...admission } = admissionOf(children.runs.returned.children[0])
  assert.throws(() => replayHistory(children.runs.returned.children[0].history, admission), /ADMISSION_MISMATCH parent/)
  const { history } = structuredClone(children.runs.returned.parent)
  for (const { delivery } of history.events) if (delivery) delivery.child &&= digest('other')
  assert.throws(() => replayHistory(history, admissionOf({ history })), /WRONG_CHILD/)
  assert.throws(() => childAdmission({ effect: 'a', child: 'b' }, {}), /WRONG_CHILD/)
  assert.throws(() => childOutcome({ status: 'pending' }), /CHILD_OPEN/)
})

test('a child fault keeps its class and an evaluation fault is permanent', () => {
  assert.deepEqual(childOutcome({ status: 'terminated', value: { fault: 'refused', code: 'X' } }).failure, { classification: 'refused', code: 'X' })
  assert.deepEqual(childOutcome({ status: 'terminated', value: { fault: 'evaluation', step: 's', code: 'MISSING_VALUE' } }).failure,
    { classification: 'permanent', code: 'MISSING_VALUE' })
})

test('a map over a child starts no more than its concurrency allows', () => {
  const orderRef = locked.catalog.find(op => op.operation === 'review').input
  const bundle = build({ go: { call: 'review', map: { item: orderRef, join: 'collect', maxConcurrency: 2 },
    input: { value: ['A', 'B', 'C'].map(order => ({ order, amount: 1 })) }, success: 'end', fault: 'end' },
  end: { return: { value: { receipt: 'done' } } } })
  const tree = hostTree(bundle, order, { workflows: { review: children.plans.child }, sources: locked.sources })
  const first = tree.parent.claim()
  tree.start(first)
  tree.start(tree.parent.claim())
  assert.equal(tree.parent.read().ready.length, 0)
  const run = tree.start(first)
  assert.equal(tree.runs.size, 2)
  run.settle(run.claim(), {}, { classification: 'permanent', code: 'DOWN' })
  tree.report(first)
  // The fault stops the join. The second child still has to end.
  const { status, ready, outstanding } = tree.parent.read()
  assert.deepEqual([status, ready.length, outstanding.length], ['pending', 0, 1])
})
