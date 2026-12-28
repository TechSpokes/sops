// The orders example: checks, safe writes and a child workflow.
// node tools/orders-example.mjs writes the lock, the plans and the vectors.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fixture } from './advanced-example.mjs'
import { payloadValidator } from './advanced.mjs'
import { contract, evaluateCheck, published } from './checks.mjs'
import { hostTree } from './children-example.mjs'
import { startedBy } from './children.mjs'
import { compose } from './compose.mjs'
import { checkComposition } from './package.mjs'
import { catalogDigest, compilePlan, digest } from './plan.mjs'
import { planExample } from './plan-example.mjs'
import { afterAnswer, afterNotStarted, settlement, statusRequest } from './reconcile.mjs'
import { renderTrace, trace } from './trace.mjs'
import { readWorkflow } from './workflow.mjs'

const at = path => new URL('../' + path, import.meta.url)
const read = path => readFileSync(at(path), 'utf8')
export const source = read('examples/orders/workflow.yaml')
export const review = read('examples/orders/review.yaml')

function dependencies() {
  const bytes = readFileSync(at('examples/orders/payloads.json'))
  const id = JSON.parse(bytes).$id
  return { lock: { lockVersion: '1.0.0', entry: 'org.example.orders', resources: [{ alias: 'org.example.orders',
    id, retrieval: id, dialect: 'https://json-schema.org/draft/2020-12/schema', version: '1.0.0', imports: [published.entry.alias],
    integrity: 'sha256-' + createHash('sha256').update(bytes).digest('hex') }, published.entry] },
  catalogIntegrity: catalogDigest(JSON.parse(read('examples/orders/catalog.json'))) }
}

export const deps = () => planExample('orders')
export const order = { order: 'A1', amount: 30 }
const large = { order: 'A1', amount: 300 }
const from = pointer => ({ from: pointer })
const literal = value => ({ value })
const requirement = (name, operation) => ({ contract: 'https://contracts.example.org/orders/' + name + '/1', operation })

// The example's contract with other steps. Each published check is a slot.
export function document(steps, start = Object.keys(steps)[0]) {
  const doc = readWorkflow(source)
  Object.assign(doc.requires, { desk: requirement('desk', 'notify'), ledger: requirement('payments', 'chargeStatus') },
    Object.fromEntries(contract.map(op => [op.operation, { contract: op.contract, operation: op.operation }])))
  const text = JSON.stringify(steps)
  for (const slot of Object.keys(doc.requires)) if (!text.includes('"call":"' + slot + '"')) delete doc.requires[slot]
  return { ...doc, start, steps }
}
const show = pointer => ({ return: { object: { receipt: from(pointer) } } })
const unavailable = { fail: 'unavailable', payload: { object: { step: from('/entry/step'), code: from('/entry/code') } } }
const charge = { call: 'payments', input: from('/input'), success: 'end', error: 'end', fault: 'unavailable' }
const compare = (call, value, than) => ({ call, input: { object: { value, ...(than && { than }) } } })

export const documents = {
  charge: { go: charge, end: show('/entry/edge'), unavailable },
  equality: { go: { ...compare('stringEquals', from('/input/order'), literal('A1')), success: 'which' },
    which: { decide: from('/steps/go/output/result'), then: 'yes', else: 'no' }, yes: show('/input/order'), no: { return: literal({ receipt: 'other' }) } },
  // A check beside a real call. Only the call is claimed.
  mixed: { go: { parallel: { a: compare('integerAtLeast', from('/input/amount'), literal(30)), b: { call: 'desk', input: from('/input') } },
    join: 'requireAll', maxConcurrency: 1, success: 'which', fault: 'unavailable' },
  which: { decide: from('/steps/go/output/a/result'), then: 'end', else: 'other' }, end: show('/steps/go/output/b/ticket'),
  other: { return: literal({ receipt: 'small' }) }, unavailable },
  // Checks do not use up `maxConcurrency` and always succeed in a collected join.
  several: { go: { parallel: { a: { call: 'desk', input: from('/input') }, b: compare('integerAtLeast', from('/input/amount'), literal(30)),
    c: { call: 'payments', input: from('/input') }, d: compare('isEmpty', from('/input/order')) },
  join: 'collect', maxConcurrency: 2, success: 'which', fault: 'unavailable' },
  which: { route: from('/steps/go/output/b/kind'), cases: { success: 'end' }, else: 'other' }, end: show('/steps/go/output/c/kind'),
  other: { return: literal({ receipt: 'none' }) }, unavailable }
}

const plans = locked => ({ ...Object.fromEntries(Object.entries(documents).map(([name, steps]) =>
  [name, compilePlan(JSON.stringify(document(steps)), locked)])),
order: compilePlan(source, locked), review: compilePlan(review, locked) })

const declared = code => ({ classification: 'declared', code })
const receipt = { receipt: 'R1' }

function finished(run) {
  const result = run.finish()
  const { events, ...admission } = result.history
  const payloads = new Map(Object.entries(result.payloads).map(([key, text]) => [key, Buffer.from(text)]))
  return { ...result, trace: renderTrace(trace(run.fold, result.history, admission, payloads)) }
}
// A run that is still open, with the calls it waits for.
function open({ history, payloads, read }) {
  const { status, ready, outstanding } = read()
  const names = requests => requests.map(({ step, itemPath, effect }) => ({ step, itemPath, effect }))
  return { history, payloads: Object.fromEntries([...payloads].map(([key, bytes]) => [key, bytes.toString()])),
    expected: { status, ready: names(ready), outstanding: names(outstanding) } }
}

// Change one catalog entry, pin the result and expect the compiler to refuse.
export function withOperation(locked, { operation, set }) {
  const catalog = structuredClone(locked.catalog)
  Object.assign(catalog.find(op => op.operation === operation), set)
  return { ...locked, catalog, catalogIntegrity: catalogDigest(catalog) }
}
function rejected(cases, steps) {
  const doc = document(steps)
  return Object.fromEntries(Object.entries(cases).map(([name, [change, error]]) => {
    try {
      compilePlan(JSON.stringify(doc), withOperation(deps(), change))
    } catch ({ message, findings }) {
      // A contract can be wrong in several ways. The error then lists each.
      if (message.startsWith(error)) return [name, { document: doc, change, error,
        ...(findings && { findings: findings.map(({ line, col, ...finding }) => finding) }) }]
      throw Error(name + ': ' + message)
    }
    throw Error(name + ' was accepted')
  }))
}

// A workflow that provides weaker effects than it has, or just enough. The
// last entry is the code that refuses it.
function declaredEffects() {
  const providing = (doc, effects) => ({ ...doc, provides: { ...doc.provides, effects } })
  const cases = {
    'write called by a workflow that provides read': [document(documents.charge), 'read', 'UNDECLARED_EFFECT'],
    'read called by a workflow that provides none': [document(answered.lookup), 'none', 'UNDECLARED_EFFECT'],
    'read called by a workflow that provides read': [document(answered.lookup), 'read'],
    'check called by a workflow that provides none': [document(documents.equality), 'none'],
    // The example calls a check, a workflow that writes and a write.
    'workflow that writes and a write, called by a workflow that provides read': [readWorkflow(source), 'read', 'WRONG_FIELDS']
  }
  return Object.fromEntries(Object.entries(cases).map(([name, [doc, effects, error]]) => {
    const changed = providing(doc, effects)
    try {
      compilePlan(JSON.stringify(changed), deps())
    } catch ({ code, pointer, findings }) {
      if (code === error) return [name, { document: changed, error, pointer, findings: findings.map(({ line, col, ...finding }) => finding) }]
      throw Error(name + ': ' + code)
    }
    if (error) throw Error(name + ' was accepted')
    return [name, { document: changed }]
  }))
}

// ---- Checks
const safe = Number.MAX_SAFE_INTEGER
const checkInputs = {
  // The three compare numbers of any kind, with or without a fraction.
  integerGreaterThan: [[101, 100], [100, 100], [99, 100], [safe, safe - 1], [-safe, safe], [12.5, 12], [12, 12.5]],
  integerAtLeast: [[101, 100], [100, 100], [99, 100], [-safe, -safe], [0.1, 0.1], [19.99, 20]],
  integerEquals: [[0, 0], [1, -1], [safe, safe], [safe, safe - 1], [0.5, 0.5], [1e21, 1e21], [0.1, 0.10000000000000002]],
  stringEquals: [['', ''], ['a', 'A'], ['é', 'e\u0301'], ['a ', 'a'], ['1', '1']],
  isEmpty: [[''], [' '], [[]], [[null]], [{}], [{ a: null }]]
}
const wrongInputs = {
  integerGreaterThan: [{ value: '2', than: 1 }, { value: 1 }],
  integerAtLeast: [{ value: true, than: 1 }],
  integerEquals: [{ value: null, than: null }, { value: 1, than: 1, unit: 'EUR' }],
  stringEquals: [{ value: 'a', than: 1 }],
  isEmpty: [{ value: 0 }, { value: null }, { value: false }, {}]
}
export function checkVectors() {
  const locked = deps()
  const compiled = plans(locked)
  const operations = new Map(contract.map(op => [op.operation, op]))
  const run = (plan, data, script = () => {}) => {
    const f = fixture(data, compiled[plan], digest('orders deployment'), { sources: locked.sources, record: true })
    script(f)
    return { plan, ...finished(f) }
  }
  return {
    results: Object.entries(checkInputs).flatMap(([operation, inputs]) => inputs.map(([value, than]) => {
      const input = than === undefined ? { value } : { value, than }
      return { operation, input, output: evaluateCheck(operations.get(operation), input) }
    })),
    invalidInputs: Object.entries(wrongInputs).flatMap(([operation, inputs]) => inputs.map(input => ({ operation, input }))),
    plans: { equality: compiled.equality, mixed: compiled.mixed, several: compiled.several },
    runs: {
      equal: run('equality', order),
      different: run('equality', { ...order, order: 'a1' }),
      'beside-a-call': run('mixed', order, f => f.settle(f.claim(), { ticket: 'T1' })),
      'beside-a-fault': run('mixed', order, f => f.settle(f.claim(), {}, { classification: 'permanent', code: 'BROKEN' })),
      // Both calls are open at once and the second one settles first.
      collected: run('several', order, f => {
        const [desk, payment] = [f.claim(), f.claim()]
        f.settle(payment, { reason: 'no funds' }, declared('declined'))
        f.settle(desk, { ticket: 'T1' })
      }),
      'collected-fault': run('several', order, f => {
        const [desk, payment] = [f.claim(), f.claim()]
        f.settle(payment, {}, { classification: 'permanent', code: 'BROKEN' })
        f.settle(desk, { ticket: 'T1' })
      }),
      // The answer arrives after the request. The step is never left.
      'cancelled-while-open': run('mixed', order, f => {
        const delivery = f.claim()
        f.append({ kind: 'cancelRequested' })
        f.settle(delivery, { ticket: 'T1' })
        f.append({ kind: 'cancelled' })
      }),
      'cancelled-before-the-end': run('equality', order, f => {
        f.append({ kind: 'cancelRequested' })
        f.append({ kind: 'cancelled' })
      })
    },
    rejections: rejected({
      'unpublished operation': [{ operation: 'chargeStatus', set: { effects: 'pure' } }, 'UNKNOWN_PURE_OPERATION chargeStatus'],
      'altered operation': [{ operation: 'stringEquals', set: { permissions: ['other'] } }, 'UNKNOWN_PURE_OPERATION stringEquals']
    }, documents.mixed)
  }
}

// ---- Writes
const policy = { maxAttempts: 3, backoff: { initialMs: 100, factor: 2, maxMs: 300 }, deadlineMs: 1000 }
// A write without a status operation and a read, each with a `fault` edge,
// and the read without one. See "What an answer proves" in docs/engine.md.
const lookup = { call: 'ledger', input: { object: { key: from('/input/order'), effect: literal('sha256-' + '0'.repeat(64)), attempt: literal(1) } },
  success: 'end' }
const answered = {
  notify: { go: { call: 'desk', input: from('/input'), success: 'end', fault: 'unavailable' }, end: show('/entry/edge'), unavailable },
  lookup: { go: { ...lookup, fault: 'unavailable' }, end: show('/entry/edge'), unavailable },
  lookupWithoutFault: { go: lookup, end: show('/entry/edge') }
}
const reasons = ['invalidOutput', 'invalidError', 'timeout', 'transport', 'transient', 'interrupted']
// What each kind of operation records for each reason, and for a read also
// with the last attempt and without a policy.
function answerCases() {
  const kinds = [['none', false], ['read', false], ['write', true], ['write', false]]
  const first = { attempt: 1, elapsedMs: 0 }
  const row = (effects, reconcile, reason, policy, progress) =>
    ({ effects, reconcile, reason, policy, ...progress, ...afterAnswer({ effects, reconcile }, reason, policy ?? undefined, progress) })
  return [...kinds.flatMap(([effects, reconcile]) => reasons.map(reason => row(effects, reconcile, reason, policy, first))),
    row('read', false, 'timeout', policy, { attempt: 3, elapsedMs: 300 }), row('read', false, 'timeout', policy, { attempt: 1, elapsedMs: 901 }),
    row('read', false, 'timeout', null, first), row('none', false, 'transient', null, first), row('read', false, 'invalidOutput', null, first)]
}
export function writeVectors() {
  const locked = deps()
  const compiled = plans(locked)
  const valid = payloadValidator(locked.lock, locked.sources)
  const start = (execution = 'run-1') => fixture(order, compiled.charge, digest('orders deployment'),
    { sources: locked.sources, execution, record: true })
  const [request] = start().read().ready

  // Lose the answer of the first attempt.
  function uncertain() {
    const f = start()
    const delivery = f.claim()
    f.append({ kind: 'uncertain', delivery })
    return { f, delivery }
  }
  const key = order.order
  const done = { key, status: 'completed', output: receipt }
  const declined = { key, status: 'failed', code: 'declined', value: { reason: 'no funds' } }
  const notStarted = { key, status: 'notStarted' }
  const unknown = { key, status: 'unknown' }
  function apply(f, delivery, report) {
    const event = settlement(request, report, valid)
    if (!event) return
    const { kind, value, evidence, ...failure } = event
    if (kind === 'fencedNotStarted') f.append({ kind, delivery, evidence: f.store(evidence) })
    else f.settle(delivery, value, kind === 'failed' ? failure : undefined, evidence)
  }
  const settled = report => {
    const run = uncertain()
    apply(run.f, run.delivery, report)
    return run.f
  }
  const again = settled(notStarted)
  again.settle(again.claim(undefined, 2), receipt)
  // The last allowed attempt is proven not to have started.
  const exhausted = uncertain()
  const { kind, ...failure } = afterNotStarted({ ...policy, maxAttempts: 1 }, { attempt: 1, elapsedMs: 0 })
  exhausted.f.settle(exhausted.delivery, notStarted, failure, notStarted)

  const reports = [done, declined, notStarted, unknown,
    { key, status: 'completed' }, { ...done, output: { ticket: 'T1' } }, { ...declined, code: 'unavailable' }, { ...declined, value: {} },
    { ...done, key: 'A2' }, { ...notStarted, key: 'A2' }, { status: 'notStarted' }, { key, status: 'maybe' }, {}]
  // Runs that end without an answer that can be used.
  const others = Object.fromEntries(Object.entries(answered).map(([name, steps]) =>
    [name, compilePlan(JSON.stringify(document(steps)), locked)]))
  const begin = name => fixture(order, name ? others[name] : compiled.charge, digest('orders deployment'), { sources: locked.sources, record: true })
  // Record what the rule says for the attempt in hand. `supply` gives the
  // evidence of a fence, which for a read is its operation in the plan.
  function record(f, delivery, reason, limits, progress = { attempt: delivery.attempt, elapsedMs: 0 }) {
    const { operation, reconcile } = f.read().outstanding.find(request => request.effect === delivery.effect)
    const { events, then } = afterAnswer({ effects: operation.effects, reconcile: Boolean(reconcile) }, reason, limits, progress)
    for (const { kind, delayMs, ...rest } of events) {
      if (kind === 'failed') f.settle(delivery, {}, rest)
      else f.append({ kind, delivery, ...rest, ...(kind === 'fencedNotStarted' && { evidence: f.store(operation) }) })
    }
    return then
  }
  function unusable(name, reason, limits, finish = () => {}) {
    const f = begin(name)
    const delivery = f.claim()
    finish(f, delivery, record(f, delivery, reason, limits))
    return f
  }
  const answers = {
    cases: answerCases(),
    plans: others,
    runs: Object.fromEntries(Object.entries({
      'unusable answer of a write with a status operation': [undefined, unusable(undefined, 'invalidOutput', policy, (f, delivery) => apply(f, delivery, done))],
      'unusable answer of a write without a status operation': ['notify', unusable('notify', 'invalidOutput', policy)],
      'unusable answer of a read': ['lookup', unusable('lookup', 'invalidOutput', policy)],
      'unusable answer of a read without a fault edge': ['lookupWithoutFault', unusable('lookupWithoutFault', 'invalidOutput', policy)],
      'unusable error of a write with a status operation': [undefined, unusable(undefined, 'invalidError', policy, (f, delivery) => apply(f, delivery, declined))],
      'unusable error of a write without a status operation': ['notify', unusable('notify', 'invalidError', policy)],
      'unusable error of a read': ['lookup', unusable('lookup', 'invalidError', policy)],
      'unusable error of a read without a fault edge': ['lookupWithoutFault', unusable('lookupWithoutFault', 'invalidError', policy)],
      'lost answer of a read with another attempt': ['lookup', unusable('lookup', 'timeout', policy, f => f.settle(f.claim(undefined, 2), unknown))],
      'lost answer of a read without a policy': ['lookup', unusable('lookup', 'timeout')]
    }).map(([name, [plan, f]]) => [name, { ...(plan && { plan }), ...finished(f) }])),
    open: { 'lost answer of a write without a status operation': { plan: 'notify', ...open(unusable('notify', 'timeout', policy)) } }
  }
  // Replace the evidence of one event. A replay must reject each of these.
  const forged = (run, kind, evidence) => {
    const { history, payloads } = structuredClone(finished(run))
    const event = history.events.find(e => e.kind === kind)
    const text = JSON.stringify(evidence)
    event.evidence = 'sha256-' + createHash('sha256').update(text).digest('hex')
    return { history, payloads: { ...payloads, [event.evidence]: text }, error: 'INVALID_EVIDENCE' }
  }
  // Drop the report of the event that settles the call. After `uncertain`
  // the report decides, and it alone shows that no attempt is left.
  const bare = (run, kind) => {
    const { history, payloads } = structuredClone(finished(run))
    delete history.events.find(e => e.kind === kind).evidence
    return { history, payloads, error: 'INVALID_EVIDENCE' }
  }
  return {
    plan: compiled.charge,
    // A new run of the same order has another effect and the same key.
    requests: ['run-1', 'run-2'].map(execution => {
      const { effect, businessKey } = start(execution).read().ready[0]
      return { execution, effect, businessKey }
    }),
    status: { operation: request.reconcile.operation, input: statusRequest(request, { attempt: 1 }).input },
    reports: reports.map(report => {
      try {
        return { report, event: settlement(request, report, valid)?.kind ?? null }
      } catch (error) {
        return { report, error: error.message }
      }
    }),
    retry: { policy, cases: [[1, 0], [2, 0], [3, 0], [1, 900], [1, 901]].map(([attempt, elapsedMs]) =>
      ({ attempt, elapsedMs, expected: afterNotStarted(policy, { attempt, elapsedMs }) })) },
    runs: { completed: finished(settled(done)), failed: finished(settled(declined)), 'not-started': finished(again), 'retry-exhausted': finished(exhausted.f) },
    open: { unknown: open(settled(unknown)) },
    answers,
    effects: declaredEffects(),
    forged: {
      'fence with a completed report': forged(again, 'fencedNotStarted', done),
      'fence with an unknown report': forged(again, 'fencedNotStarted', unknown),
      'fence for another key': forged(again, 'fencedNotStarted', { ...notStarted, key: 'A2' }),
      'success with another output': forged(settled(done), 'succeeded', { ...done, output: { receipt: 'R2' } }),
      'success for another key': forged(settled(done), 'succeeded', { ...done, key: 'A2' }),
      'refusal without one': forged(settled(declined), 'failed', notStarted),
      'exhausted without a fence': forged(exhausted.f, 'failed', unknown),
      'success after uncertain without a report': bare(settled(done), 'succeeded'),
      'declared error after uncertain without a report': bare(settled(declined), 'failed'),
      'exhausted without a report': bare(exhausted.f, 'failed')
    },
    rejections: rejected({
      'key of another type': [{ operation: 'charge', set: { businessKey: '/amount' } }, 'INVALID_BUSINESS_KEY /requires/payments'],
      'key that cannot exist': [{ operation: 'charge', set: { businessKey: '/other' } }, 'INVALID_BUSINESS_KEY /requires/payments'],
      'status operation that writes': [{ operation: 'charge', set: { reconcile: 'charge' } }, 'INVALID_RECONCILE charge'],
      'status operation that is missing': [{ operation: 'charge', set: { reconcile: 'other' } }, 'INVALID_RECONCILE charge'],
      'status operation with another input': [{ operation: 'chargeStatus', set: { input: { $ref: 'https://schemas.example.org/orders/order/1' } } },
        'INVALID_RECONCILE /requires/payments']
    }, documents.charge)
  }
}

// ---- Children
const decide = (run, kind, actor = 'alice') => {
  const [{ subject }] = run.read().ready
  run.signal(kind === 'timeout' ? { kind, elapsedMs: 172800000 } : { kind, actor, permission: 'approveOrder', subject }, () => true)
}
const notify = run => run.settle(run.claim(), { ticket: 'T1' })
const pay = tree => tree.parent.settle(tree.parent.claim(), receipt)

const scripts = {
  returned(tree, delivery) {
    const child = tree.start(delivery)
    notify(child)
    decide(child, 'approved')
    child.finish()
    tree.report(delivery)
    if (tree.report(delivery)) throw Error('A duplicate completion was recorded')
    pay(tree)
  },
  declared(tree, delivery) {
    const child = tree.start(delivery)
    notify(child)
    decide(child, 'rejected')
    child.finish()
    tree.report(delivery)
  },
  fault(tree, delivery) {
    const child = tree.start(delivery)
    child.settle(child.claim(), {}, { classification: 'transient', code: 'DESK_DOWN' })
    child.finish()
    tree.report(delivery)
  },
  // The parent is cancelled while a person is still asked.
  cancelled(tree, delivery) {
    const child = tree.start(delivery)
    notify(child)
    const wait = child.claim()
    tree.cancel()
    child.settle(wait, { kind: 'approved', actor: 'alice', permission: 'approveOrder', id: 'late', request: wait.effect,
      elapsedMs: 5, subject: digest(large) })
    child.append({ kind: 'cancelled' })
    tree.report(delivery)
    tree.parent.append({ kind: 'cancelled' })
  },
  // The start was lost, but the child exists. Its result settles the call.
  'uncertain-found'(tree, delivery) {
    tree.start(delivery)
    tree.parent.append({ kind: 'uncertain', delivery })
    if (!tree.lookup(delivery)) throw Error('CHILD_MISSING')
    scripts.declared(tree, delivery)
  },
  // The start never arrived. The second attempt addresses the same child.
  'uncertain-not-found'(tree, delivery) {
    tree.parent.append({ kind: 'uncertain', delivery })
    if (tree.lookup(delivery)) throw Error('CHILD_FOUND')
    scripts.declared(tree, tree.parent.claim(undefined, 2))
  }
}
export function childVectors() {
  const locked = deps()
  const { order: parent, review: child } = plans(locked)
  const tree = () => hostTree(parent, large, { workflows: { review: child }, sources: locked.sources })
  const runs = Object.fromEntries(Object.entries(scripts).map(([name, script]) => {
    const t = tree()
    script(t, t.parent.claim())
    return [name, { parent: finished(t.parent), children: [...t.runs.values()].map(finished) }]
  }))
  const waiting = tree()
  notify(waiting.start(waiting.parent.claim()))
  const [review] = waiting.runs.values()
  review.claim()
  // A run that nothing called has the ID of the child. The call does not
  // wait for it, also when a person has been asked there already.
  const taken = tree()
  const call = taken.parent.claim()
  const other = taken.occupy(call, large)
  notify(other)
  taken.report(call)
  // The same when the start is uncertain. The lookup does not find a child.
  const lost = tree()
  const unsure = lost.parent.claim()
  const second = lost.occupy(unsure, large)
  lost.parent.append({ kind: 'uncertain', delivery: unsure })
  if (lost.lookup(unsure)) throw Error('CHILD_FOUND')
  // A parent that is cancelled does not reach the other run.
  const stopped = tree()
  const late = stopped.parent.claim()
  const third = stopped.occupy(late, large)
  notify(third)
  stopped.cancel()
  stopped.report(late)
  stopped.parent.append({ kind: 'cancelled' })
  // The header that a run under that ID must have, and others it may be found with.
  const { execution, revision, step, itemPath, effect } = call
  const header = { execution, revision, step, itemPath, effect }
  const headers = Object.entries({ 'this call': header, 'no header': undefined, 'another execution': { ...header, execution: 'order-A2' },
    'another revision': { ...header, revision: child.revision }, 'another step': { ...header, step: 'charge' },
    'another item': { ...header, itemPath: [0] }, 'another effect': { ...header, effect: digest('other') } })
    .map(([name, parent]) => ({ name, ...(parent && { parent }), started: startedBy(call, parent) }))
  return { plans: { parent, child }, compositions: compositions(locked, { orders: parent, review: child }), runs,
    open: { waiting: { parent: open(waiting.parent), children: [open(review)] } },
    foreign: { delivery: call, headers, runs: { 'run-without-parent': { parent: finished(taken.parent), other: open(other) },
      'uncertain-start': { parent: finished(lost.parent), other: open(second) },
      'cancelled-parent': { parent: finished(stopped.parent), other: open(third) } } },
    cancelledWaits: cancelledWaits(locked, child) }
}

// A run that is cancelled while it waits for a signal or a decision. The
// host closes the open request with a fence and the run ends then. An answer
// that is recorded before the fence still settles its step. See docs/history.md.
function cancelledWaits(locked, review) {
  const hold = compilePlan(JSON.stringify(document({
    hold: { wait: { source: 'https://example.org/events', type: 'order.released', correlation: from('/input/order'),
      reply: { $ref: 'https://schemas.example.org/orders/confirmation/1' }, timeoutMs: 172800000 }, received: 'end', timeout: 'late' },
    end: { return: from('/steps/hold/output') }, late: { return: literal({ receipt: 'none' }) }
  })), locked)
  // Start a run and claim its wait. `answer` is what arrives for it.
  const kinds = {
    wait: () => {
      const f = fixture(large, hold, digest('orders deployment'), { sources: locked.sources, record: true })
      const delivery = f.claim()
      return { f, delivery, answer: { kind: 'reply', source: 'https://example.org/events', type: 'order.released', correlation: large.order,
        value: receipt, id: 'event-1', request: delivery.effect, elapsedMs: 5 } }
    },
    approval: () => {
      const f = fixture(large, review, digest('orders deployment'), { sources: locked.sources, record: true })
      notify(f)
      const delivery = f.claim()
      return { f, delivery, answer: { kind: 'approved', actor: 'alice', permission: 'approveOrder', id: 'decision-1', request: delivery.effect,
        elapsedMs: 5, subject: digest(large) } }
    }
  }
  const request = { kind: 'cancelRequested' }
  const fence = ({ f, delivery }) => ({ kind: 'fencedNotStarted', delivery, evidence: f.store({ request: delivery.effect, closed: 'cancelRequested' }) })
  const orders = {
    'closed by the cancellation': run => [request, fence(run), { kind: 'cancelled' }],
    'answer after the request and before the fence': run => [request, 'answer', { kind: 'cancelled' }],
    'answer before the request': run => ['answer', request, { kind: 'cancelled' }]
  }
  const refused = {
    'closed while the request is open': [() => [request], () => ({ kind: 'cancelled' }), 'UNRESOLVED'],
    'answer after the fence': [run => [request, fence(run)], () => 'answer', 'INVALID_TRANSITION']
  }
  const apply = (run, event) => event === 'answer' ? run.f.settle(run.delivery, run.answer) : run.f.append(event)
  return { plan: hold, ...Object.fromEntries(Object.entries(kinds).map(([kind, start]) => [kind, {
    runs: Object.fromEntries(Object.entries(orders).map(([name, events]) => {
      const run = start()
      for (const event of events(run)) apply(run, event)
      return [name, finished(run.f)]
    })),
    refused: Object.entries(refused).map(([name, [before, last, error]]) => {
      const run = start()
      for (const event of before(run)) apply(run, event)
      const event = last(run)
      try {
        apply(run, event)
      } catch ({ message }) {
        if (message !== error) throw Error(name + ': ' + message)
        const payloads = Object.fromEntries([...run.f.payloads].map(([key, bytes]) => [key, bytes.toString()]))
        // The event that is refused. For an answer it is the signal.
        return { name, history: run.f.history, payloads, status: run.f.read().status, event: event === 'answer' ? { kind: 'succeeded', delivery: run.delivery, value: run.answer } : event, error }
      }
      throw Error(name + ' was accepted')
    })
  }])) }
}

// One change to the committed composition for each code.
function compositions(locked, bundles) {
  const manifest = { entry: 'orders', workflows: Object.fromEntries(Object.entries(bundles).map(([name, { revision }]) => [name, revision])) }
  const bindings = bundle => ({ bindings: bundle.plan.nodes.filter(node => node.slot)
    .map(({ slot }) => ({ slot, ...(slot === 'review' && { workflow: bundles.review.revision }) })) })
  const workflows = new Map(Object.entries(bundles).map(([name, bundle]) => [name, { bundle, bindings: bindings(bundle) }]))
  const cases = {
    valid: [() => {}],
    'status operation not offered': [app => { app.components.payments.provides.pop() }, 'MISSING_RECONCILE orders.payments'],
    'workflow described as remote': [app => { app.components.review.kind = 'remote' }, 'COMPOSITION_MISMATCH components'],
    'another entry': [app => {
      app.entry = 'review'
      for (const name of ['orders', 'payments']) delete app.components[name]
      delete app.bindings.orders
    }, 'COMPOSITION_MISMATCH entry']
  }
  return Object.entries(cases).map(([name, [edit, error]]) => {
    const application = composition()
    edit(application)
    let found
    try {
      compose(locked.catalog, application, locked)
      checkComposition(manifest, application, workflows)
    } catch ({ message }) {
      found = message
    }
    if (found !== error) throw Error(name + ': ' + found)
    return { name, composition: application, ...(error && { error }) }
  })
}

export function composition() {
  const locked = deps()
  const { order: parent, review: child } = plans(locked)
  const requires = plan => Object.fromEntries(plan.nodes.filter(node => node.slot && node.operation.effects !== 'pure')
    .map(({ slot, operation }) => [slot, { contract: operation.contract, operation: operation.operation }]))
  const find = names => locked.catalog.filter(op => names.includes(op.operation))
  return { schemaVersion: '1.1.0', entry: 'orders', components: {
    orders: { kind: 'workflow', provides: [parent.plan.provides], requires: requires(parent.plan) },
    review: { kind: 'workflow', provides: [child.plan.provides], requires: requires(child.plan) },
    payments: { kind: 'remote', provides: find(['charge', 'chargeStatus']), requires: {} },
    desk: { kind: 'remote', provides: find(['notify']), requires: {} }
  }, bindings: { orders: { review: 'review', payments: 'payments' }, review: { desk: 'desk' } } }
}

if (import.meta.main) {
  const save = (path, value) => writeFileSync(at(path), JSON.stringify(value, null, 2) + '\n')
  save('examples/orders/dependencies.json', dependencies())
  const compiled = plans(deps())
  save('examples/orders/plan.json', compiled.order)
  save('examples/orders/review-plan.json', compiled.review)
  save('examples/orders/composition.json', composition())
  save('conformance/checks.json', checkVectors())
  save('conformance/writes.json', writeVectors())
  save('conformance/children.json', childVectors())
}
