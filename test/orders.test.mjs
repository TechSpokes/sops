import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fixture } from '../tools/advanced-example.mjs'
import { advancedReplay, payloadValidator } from '../tools/advanced.mjs'
import { contract, evaluateCheck, published } from '../tools/checks.mjs'
import { hostTree } from '../tools/children-example.mjs'
import { childAdmission, childOutcome, childRuns, startedBy } from '../tools/children.mjs'
import { childExecution, replayHistory } from '../tools/history.mjs'
import { checkVectors, childVectors, deps, document, documents, order, withOperation as changed, writeVectors } from '../tools/orders-example.mjs'
import { catalogDigest, compile, compilePlan, digest } from '../tools/plan.mjs'
import { planExample } from '../tools/plan-example.mjs'
import { afterAnswer, afterNotStarted } from '../tools/reconcile.mjs'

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
  // The three comparisons take any number, with or without a fraction.
  const answer = (operation, value, than) => checks.results.find(r => r.operation === operation && r.input.value === value && r.input.than === than)?.output.result
  assert.deepEqual([answer('integerGreaterThan', 12.5, 12), answer('integerGreaterThan', 12, 12.5), answer('integerAtLeast', 0.1, 0.1),
    answer('integerAtLeast', 19.99, 20), answer('integerEquals', 0.5, 0.5), answer('integerEquals', 1e21, 1e21),
    answer('integerEquals', 0.1, 0.10000000000000002)], [true, false, true, false, true, true, false])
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
  assert.deepEqual(start('').value, { fault: 'evaluation', step: 'go', code: 'INVALID_BUSINESS_KEY',
    findings: [{ location: '/steps/go/input/object', code: 'INVALID_BUSINESS_KEY' }] })
})

test('runs with a settled effect replay, and altered evidence is rejected', () => {
  for (const [name, run] of Object.entries(writes.runs)) assert.deepEqual(replay(writes.plan, run), run.expected, name)
  const { expected, ...open } = writes.open.unknown
  const { status, ready, outstanding } = replay(writes.plan, open)
  assert.deepEqual([status, ready, outstanding.map(o => o.effect)], [expected.status, [], expected.outstanding.map(o => o.effect)])
  for (const [name, { error, ...run }] of Object.entries(writes.forged)) assert.throws(() => replay(writes.plan, run), { message: error }, name)
  // Three of them only lack the report of the event that settles the call.
  const bare = Object.entries(writes.forged).filter(([, { history }]) => history.events.every(event => !event.evidence))
  assert.deepEqual(bare.map(([name]) => name),
    ['success after uncertain without a report', 'declared error after uncertain without a report', 'exhausted without a report'])
  // An attempt that was claimed after the fence is not uncertain, so its
  // success needs no report.
  const kinds = writes.runs['not-started'].history.events.map(event => event.kind + (event.evidence ? ' with a report' : ''))
  assert.deepEqual(kinds.slice(0, 5), ['claimed', 'uncertain', 'fencedNotStarted with a report', 'claimed', 'succeeded'])
  // A failure that says no attempt is left needs the report also without `uncertain`.
  const { history, payloads } = structuredClone(writes.forged['exhausted without a report'])
  history.events.splice(1, 1)
  history.events.forEach((event, index) => { event.sequence = index + 1 })
  assert.throws(() => replay(writes.plan, { history, payloads }), { message: 'INVALID_EVIDENCE' })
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

test('an answer that cannot be used ends the attempt by the declared effects', () => {
  const { cases, plans, runs, open } = writes.answers
  const { policy } = writes.retry
  const first = { attempt: 1, elapsedMs: 0 }
  const told = (effects, reconcile, reason, limits = policy, progress = first) => {
    const { events, then } = afterAnswer({ effects, reconcile }, reason, limits, progress)
    return [...events.map(event => Object.values(event).join(' ')), then]
  }
  const refused = ['failed invalidOutput INVALID_OUTPUT', 'fault']
  const exhausted = ['failed transient RETRY_EXHAUSTED', 'fault']
  // A complete answer proves that the call was executed. It is not sent again.
  assert.deepEqual(told('none', false, 'invalidOutput'), refused)
  assert.deepEqual(told('read', false, 'invalidOutput'), refused)
  assert.deepEqual(told('write', false, 'invalidOutput'), refused)
  assert.deepEqual(told('write', true, 'invalidOutput'), ['uncertain invalidOutput', 'reconcile'])
  // An error that the contract does not allow proves that the request
  // arrived. It ends the attempt the same way, with a code of its own.
  const mistaken = ['failed invalidOutput INVALID_ERROR', 'fault']
  for (const effects of ['none', 'read']) for (const limits of [policy, null]) assert.deepEqual(told(effects, false, 'invalidError', limits), mistaken)
  assert.deepEqual(told('write', false, 'invalidError', null), mistaken)
  assert.deepEqual(told('write', true, 'invalidError'), ['uncertain invalidOutput', 'reconcile'])
  for (const reason of ['timeout', 'transport', 'transient', 'interrupted']) {
    // A read had no effect, so it is tried again or fails. It never stays uncertain.
    for (const effects of ['none', 'read']) {
      assert.deepEqual(told(effects, false, reason), ['uncertain ' + reason, 'fencedNotStarted 100', 'retry'])
      assert.deepEqual(told(effects, false, reason, policy, { attempt: 3, elapsedMs: 300 }), exhausted)
      assert.deepEqual(told(effects, false, reason, null), exhausted)
    }
    // A write may have happened and is never sent again without evidence.
    assert.deepEqual(told('write', true, reason), ['uncertain ' + reason, 'reconcile'])
    assert.deepEqual(told('write', false, reason, null), ['uncertain ' + reason, 'uncertain'])
  }
  assert.throws(() => afterAnswer({ effects: 'pure' }, 'timeout', policy, first), /INVALID_EFFECTS/)
  for (const { effects, reconcile, reason, policy: limits, attempt, elapsedMs, events, then } of cases)
    assert.deepEqual(afterAnswer({ effects, reconcile }, reason, limits ?? undefined, { attempt, elapsedMs }), { events, then })
  assert.equal(cases.length, 29)
  // A read with no attempt left records the failure alone.
  assert.deepEqual(cases.filter(c => c.then === 'fault' && c.events[0].code === 'RETRY_EXHAUSTED').map(c => c.events.length), [1, 1, 1, 1])

  // The recorded events replay, and a failed attempt takes the fault edge.
  const end = Object.fromEntries(Object.entries(runs).map(([name, { plan, expected, trace, ...run }]) => {
    assert.deepEqual(replay(plan ? plans[plan] : writes.plan, run), expected, name)
    return [name, [...run.history.events.filter(e => e.kind !== 'transition' && e.kind !== 'claimed').map(e => e.kind), JSON.stringify(expected.value)]]
  }))
  const unavailable = code => JSON.stringify({ code: 'unavailable', value: { code, step: 'go' } })
  assert.deepEqual(end, {
    'unusable answer of a write with a status operation': ['uncertain', 'succeeded', 'returned', '{"receipt":"success"}'],
    'unusable answer of a write without a status operation': ['failed', 'terminated', unavailable('INVALID_OUTPUT')],
    'unusable answer of a read': ['failed', 'terminated', unavailable('INVALID_OUTPUT')],
    'unusable answer of a read without a fault edge': ['failed', 'terminated', '{"fault":"invalidOutput","code":"INVALID_OUTPUT"}'],
    'unusable error of a write with a status operation': ['uncertain', 'failed', 'returned', '{"receipt":"error"}'],
    'unusable error of a write without a status operation': ['failed', 'terminated', unavailable('INVALID_ERROR')],
    'unusable error of a read': ['failed', 'terminated', unavailable('INVALID_ERROR')],
    'unusable error of a read without a fault edge': ['failed', 'terminated', '{"fault":"invalidOutput","code":"INVALID_ERROR"}'],
    'lost answer of a read with another attempt': ['uncertain', 'fencedNotStarted', 'succeeded', 'returned', '{"receipt":"success"}'],
    'lost answer of a read without a policy': ['failed', 'terminated', unavailable('RETRY_EXHAUSTED')]
  })
  // The second attempt of the read keeps the effect and has its own delivery.
  const [one, two] = runs['lost answer of a read with another attempt'].history.events.filter(e => e.kind === 'claimed').map(e => e.delivery)
  assert.deepEqual([one.effect === two.effect, one.delivery === two.delivery, two.attempt], [true, false, 2])
  const [[, { plan, expected, ...waiting }]] = Object.entries(open)
  assert.deepEqual([replay(plans[plan], waiting).status, replay(plans[plan], waiting).ready], ['pending', []])
  assert.equal(expected.outstanding.length, 1)
})

const byRevision = new Map(Object.values(children.plans).map(bundle => [bundle.revision, bundle]))
test('an attempt that no answer of the provider settles is settled by the existing events', () => {
  const plans = load('conformance/migrations.json').plans
  const [small, large] = [{ order: 'A1', amount: 30 }, { order: 'A1', amount: 300 }]
  // `desk` is a write without a status operation, `charge` one with it.
  const run = (plan, input, script) => {
    const f = fixture(input, plans[plan], digest('d'), { sources: locked.sources, record: true })
    const open = f.claim()
    f.append({ kind: 'uncertain', delivery: open })
    script(f, open)
    return [f.read().status, ...f.history.events.slice(-2).map(event => event.kind)]
  }
  const note = { note: 'the connection was refused' }
  const notStarted = { key: 'A1', status: 'notStarted' }
  // An operator settles a write without a status operation by the event
  // alone. `evidence` there is read as a status report.
  assert.deepEqual(run('review', large, (f, open) => f.settle(open, { ticket: 'T1' })), ['pending', 'uncertain', 'succeeded'])
  assert.throws(() => run('review', large, (f, open) => f.settle(open, { ticket: 'T1' }, undefined, note)), /INVALID_EVIDENCE/)
  // The account of the host fences a write without a status operation.
  // With one, the fence needs the report.
  const fence = evidence => (f, open) => f.append({ kind: 'fencedNotStarted', delivery: open, evidence: f.store(evidence) })
  assert.deepEqual(run('review', large, fence(note)), ['pending', 'uncertain', 'fencedNotStarted'])
  assert.throws(() => run('orders', small, fence(note)), /INVALID_EVIDENCE/)
  assert.deepEqual(run('orders', small, fence(notStarted)), ['pending', 'uncertain', 'fencedNotStarted'])
  // No attempt left, without a report: the failure has no evidence.
  assert.deepEqual(run('review', large, (f, open) => f.settle(open, note, { classification: 'transient', code: 'RETRY_EXHAUSTED' })).slice(1),
    ['uncertain', 'failed'])
  // The first settlement stands.
  assert.throws(() => run('review', large, (f, open) => {
    f.settle(open, { ticket: 'T1' })
    f.settle(open, { ticket: 'T2' })
  }), /CONFLICTING_RECEIPT/)
  // A run that is asked to cancel waits for a write of unknown fate, and
  // ends once it is fenced or turns out to be done.
  const cancel = then => (f, open) => {
    f.append({ kind: 'cancelRequested' })
    then(f, open)
  }
  assert.deepEqual(run('orders', small, cancel(() => {})), ['cancelling', 'uncertain', 'cancelRequested'])
  assert.throws(() => run('orders', small, cancel(f => f.append({ kind: 'cancelled' }))), /UNRESOLVED/)
  assert.deepEqual(run('orders', small, cancel((f, open) => {
    fence(notStarted)(f, open)
    f.append({ kind: 'cancelled' })
  })), ['cancelled', 'fencedNotStarted', 'cancelled'])
  assert.deepEqual(run('orders', small, cancel((f, open) => {
    f.settle(open, { receipt: 'R1' }, undefined, { key: 'A1', status: 'completed', output: { receipt: 'R1' } })
    f.append({ kind: 'cancelled' })
  })), ['cancelled', 'succeeded', 'cancelled'])
})

test('a text with half of a surrogate pair is refused at the doors of a 1.2.0 plan', () => {
  const plans = load('conformance/migrations.json').plans
  const answer = ticket => {
    const f = fixture({ order: 'A1', amount: 300 }, plans.review, digest('d'), { sources: locked.sources, record: true })
    f.settle(f.claim(), { ticket })
    return f.read().status
  }
  assert.equal(answer('T\ud83d\ude00'), 'pending')
  // Such an output fits no schema, so a host records the answer as one
  // that cannot be used. A history that holds it as an output is refused.
  assert.throws(() => answer('T\ud83d'), /INVALID_PAYLOAD/)
  assert.throws(() => answer('\ude00T'), /INVALID_PAYLOAD/)
  // The input of a run is a door as well.
  assert.throws(() => fixture({ order: 'A\ud83d', amount: 300 }, plans.review, digest('d'), { sources: locked.sources }).read(), /INVALID_PAYLOAD/)
})

test('a workflow declares at least the effects of the operations it calls', () => {
  const told = Object.fromEntries(Object.entries(writes.effects).map(([name, { document: doc, error, pointer, findings }]) => {
    // The stored verdict is what the compiler says about the stored document.
    if (error) assert.throws(() => compilePlan(JSON.stringify(doc), locked), { code: error, pointer }, name)
    else assert.equal(compile(JSON.stringify(doc), locked).diagnostics.some(d => d.code === 'UNDECLARED_EFFECT'), false, name)
    return [name, error ? [error, pointer, ...findings.map(f => f.location + ' needs ' + f.found + ', not ' + f.expected)] : 'compiles']
  }))
  assert.deepEqual(told, {
    'write called by a workflow that provides read': ['UNDECLARED_EFFECT', '/requires/payments', '/requires/payments needs write, not read'],
    'read called by a workflow that provides none': ['UNDECLARED_EFFECT', '/requires/ledger', '/requires/ledger needs read, not none'],
    'read called by a workflow that provides read': 'compiles',
    'check called by a workflow that provides none': 'compiles',
    // A called workflow counts with the effects that it provides.
    'workflow that writes and a write, called by a workflow that provides read': ['WRONG_FIELDS', '/requires',
      '/requires/payments needs write, not read', '/requires/review needs write, not read']
  })
  // The frozen versions are not checked. Their declared effects stay a claim.
  const advanced = readFileSync(new URL('../examples/workflows/advanced.yaml', import.meta.url), 'utf8')
  const plans = planExample()
  const writing = plans.catalog.map(op => ({ ...op, effects: op.effects === 'read' ? 'write' : op.effects }))
  const stronger = { ...plans, catalog: writing, catalogIntegrity: catalogDigest(writing) }
  const { bundle, diagnostics } = compile(advanced, stronger)
  assert.deepEqual([bundle.plan.schemaVersion, bundle.plan.provides.effects], ['1.1.0', 'read'])
  assert.ok(bundle.plan.nodes.some(node => node.operation?.effects === 'write'))
  assert.equal(diagnostics.some(d => d.code === 'UNDECLARED_EFFECT'), false)
})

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

test('a run that the call did not start is not its child', () => {
  const { delivery, headers, runs } = children.foreign
  // Only the header that names this call makes a run under the ID its child.
  assert.deepEqual(Object.fromEntries(headers.map(({ name, parent, started }) => {
    assert.equal(startedBy(delivery, parent), started, name)
    return [name, started]
  })), { 'this call': true, 'no header': false, 'another execution': false, 'another revision': false, 'another step': false,
    'another item': false, 'another effect': false })
  const { parent, other } = runs['run-without-parent']
  assert.equal(other.history.execution, delivery.child)
  assert.equal(other.history.parent, undefined)
  // The parent does not wait. The call fails and the step takes its fault edge.
  const failed = parent.history.events.find(event => event.kind === 'failed')
  assert.deepEqual([failed.classification, failed.code, failed.delivery.child], ['permanent', 'WRONG_CHILD', delivery.child])
  assert.deepEqual(JSON.parse(parent.payloads[failed.payload]), { execution: delivery.child, parent: null })
  assert.deepEqual(replay(children.plans.parent, parent), parent.expected)
  assert.deepEqual([parent.expected.status, parent.expected.value],
    ['terminated', { code: 'unavailable', value: { step: 'review', code: 'WRONG_CHILD' } }])
  // The other run goes on as before.
  assert.deepEqual(replay(children.plans.child, other).outstanding.map(request => request.step), [])
  assert.deepEqual(replay(children.plans.child, other).ready.map(request => request.step), ['ask'])
  // A lookup after an uncertain start does not take that run for the
  // child. The call ends in the same way, without a fence.
  const lost = runs['uncertain-start']
  assert.deepEqual(lost.parent.history.events.filter(event => event.delivery).map(event => event.kind), ['claimed', 'uncertain', 'failed'])
  assert.deepEqual(lost.parent.expected.value, { code: 'unavailable', value: { step: 'review', code: 'WRONG_CHILD' } })
  assert.deepEqual(replay(children.plans.parent, lost.parent), lost.parent.expected)
  assert.deepEqual(lost.other.history.events.map(event => event.kind), [])
  // Cancelling the parent does not reach that run. The parent ends as
  // cancelled once the call has ended, and the other run still waits.
  const stopped = runs['cancelled-parent']
  assert.deepEqual(stopped.parent.history.events.map(event => event.kind).filter(kind => kind !== 'transition'),
    ['claimed', 'cancelRequested', 'failed', 'cancelled'])
  assert.equal(stopped.parent.expected.status, 'cancelled')
  assert.deepEqual(replay(children.plans.parent, stopped.parent), stopped.parent.expected)
  assert.equal(stopped.other.history.events.some(event => event.kind === 'cancelRequested'), false)
  assert.deepEqual([stopped.other.expected.status, replay(children.plans.child, stopped.other).ready.map(request => request.step)], ['pending', ['ask']])
  const host = () => hostTree(children.plans.parent, { order: 'A1', amount: 300 }, { workflows: { review: children.plans.child }, sources: locked.sources })
  for (const act of ['lookup', 'cancel']) {
    const tree = host()
    const call = tree.parent.claim()
    const other = tree.occupy(call, { order: 'A1', amount: 300 })
    assert.equal(tree[act](call) ?? false, false, act)
    assert.deepEqual(other.history.events, [], act)
  }
  // A child of this parent is found and is cancelled with it.
  const own = host()
  const started = own.parent.claim()
  const child = own.start(started)
  assert.equal(own.lookup(started), true)
  own.cancel()
  assert.equal(child.history.events.at(-1).kind, 'cancelRequested')
  // Without the rule the host would pass on whatever that run ends with.
  const tree = hostTree(children.plans.parent, { order: 'A1', amount: 300 }, { workflows: { review: children.plans.child }, sources: locked.sources })
  const call = tree.parent.claim()
  const mine = tree.start(call)
  assert.ok(startedBy(call, mine.admission.parent))
  assert.throws(() => tree.report(call), /CHILD_OPEN/)
})

test('a cancelled run closes its open wait with a fence and ends then', () => {
  const { plan, ...kinds } = children.cancelledWaits
  const plans = { wait: plan, approval: children.plans.child }
  const step = { wait: 'hold', approval: 'ask' }
  const tail = (kind, events) => events.map(event => event.kind).slice(kind === 'wait' ? 0 : 3).join(' ')
  for (const [kind, { runs, refused }] of Object.entries(kinds)) {
    assert.equal(plans[kind].plan.schemaVersion, '1.2.0')
    assert.deepEqual(Object.fromEntries(Object.entries(runs).map(([name, { trace, ...run }]) => {
      const result = replay(plans[kind], run)
      assert.deepEqual(result, run.expected, name)
      // The cancellation overtakes the edge, so the step has no entry.
      assert.ok(!trace.includes(step[kind] + ' ->'), name)
      return [name, [tail(kind, run.history.events), result.status]]
    })), {
      'closed by the cancellation': ['claimed cancelRequested fencedNotStarted cancelled', 'cancelled'],
      'answer after the request and before the fence': ['claimed cancelRequested succeeded cancelled', 'cancelled'],
      'answer before the request': ['claimed succeeded cancelRequested cancelled', 'cancelled']
    }, kind)
    // The run is not closed while the request is open, and a fenced one takes no answer.
    assert.deepEqual(refused.map(({ name, history, payloads, status, event, error }) => {
      assert.equal(replay(plans[kind], { history, payloads }).status, status, name)
      const { value, ...rest } = event
      const text = JSON.stringify(value ?? null)
      const payload = 'sha256-' + createHash('sha256').update(text).digest('hex')
      const events = [...history.events, { ...rest, ...(value && { payload }), sequence: history.events.length + 1 }]
      assert.throws(() => replay(plans[kind], { history: { ...history, events }, payloads: { ...payloads, [payload]: text } }),
        { message: error }, name)
      return [name, tail(kind, events), status, error]
    }), [
      ['closed while the request is open', 'claimed cancelRequested cancelled', 'cancelling', 'UNRESOLVED'],
      ['answer after the fence', 'claimed cancelRequested fencedNotStarted succeeded', 'cancelling', 'INVALID_TRANSITION']
    ], kind)
  }
  // The evidence of the fence is a digest that must be there. Nothing reads
  // the record behind it, so a replay does not need its bytes.
  for (const [kind, { runs }] of Object.entries(kinds)) {
    const { history, payloads, expected } = runs['closed by the cancellation']
    const fence = history.events.find(event => event.kind === 'fencedNotStarted')
    assert.match(fence.evidence, /^sha256-[0-9a-f]{64}$/, kind)
    const { [fence.evidence]: record, ...rest } = payloads
    assert.ok(record, kind)
    assert.deepEqual(replay(plans[kind], { history, payloads: rest }), expected, kind)
    const bare = history.events.map(({ evidence, ...event }) => event.kind === 'fencedNotStarted' ? event : { ...event, ...(evidence && { evidence }) })
    assert.throws(() => replay(plans[kind], { history: { ...history, events: bare }, payloads }), /^Error: INVALID_HISTORY/, kind)
  }
  // The published run of 1.1 has an answer after the request and no fence. It stays valid.
  const { history } = load('conformance/advanced.json').cancelled
  assert.deepEqual(history.events.map(event => event.kind), ['claimed', 'cancelRequested', 'succeeded', 'cancelled'])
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
