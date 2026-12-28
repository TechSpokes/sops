import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compilePlan, digest } from '../tools/plan.mjs'
import { planExample } from '../tools/plan-example.mjs'
import { advancedReplay } from '../tools/advanced.mjs'
import { replayHistory } from '../tools/history.mjs'
import { checkProfiles } from '../tools/profiles.mjs'
import { views } from '../tools/views.mjs'
import { readWorkflow, workflowGraph } from '../tools/workflow.mjs'
import { fixture, source as advanced } from '../tools/advanced-example.mjs'
import { deps, document, documents, host, input as request, source, vectors } from '../tools/support-example.mjs'

const read = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url)))
const { plans, runs, rejections } = read('conformance/outcomes.json')

test('the example, its lock and the vectors match regenerated values', () => {
  assert.deepEqual(vectors(), read('conformance/outcomes.json'))
  assert.deepEqual(compilePlan(source, deps()), read('examples/support/plan.json'))
})

test('every run replays at every prefix', () => {
  const folds = Object.fromEntries(Object.entries(plans).map(([name, plan]) => [name, advancedReplay(plan, deps().sources)]))
  for (const [name, { plan, history, payloads, expected }] of Object.entries(runs)) {
    const { events, ...admission } = history
    const bytes = new Map(Object.entries(payloads).map(([k, v]) => [k, Buffer.from(v)]))
    for (let i = 0; i <= events.length; i++) {
      const state = folds[plan]({ ...history, events: events.slice(0, i) }, admission, bytes)
      if (events[i]?.kind === 'claimed') assert.equal(state.ready[0].effect, events[i].delivery.effect, name)
      if (i === events.length) assert.deepEqual(state, expected, name)
    }
  }
})

test('invalid documents are rejected with a code', () => {
  for (const [name, { document, error }] of Object.entries(rejections))
    assert.throws(() => compilePlan(JSON.stringify(document), deps()), { code: error }, name)
})

// The plan of a vector labelled as an earlier version.
function labelled(key, version) {
  const plan = { ...plans[key].plan, schemaVersion: version }
  return { ...plans[key], plan, revision: digest(plan) }
}
// The state of a run before its last recorded event.
function before(name) {
  const { plan, history, payloads } = runs[name]
  const { events, ...admission } = history
  const bytes = new Map(Object.entries(payloads).map(([k, v]) => [k, Buffer.from(v)]))
  return advancedReplay(plans[plan], deps().sources)({ ...admission, events: events.slice(0, -1) }, admission, bytes)
}

test('a step that reads several wrong fields ends the run with every one of them', () => {
  const value = name => runs[name].expected.value
  const missing = key => ({ location: '/steps/end/return/object/detail/object/' + key + '/from', code: 'MISSING_VALUE' })
  // The document names b, a, 10. The list is in canonical key order.
  assert.deepEqual(value('wrong-fields-three'), { fault: 'evaluation', step: 'end', code: 'WRONG_FIELDS',
    findings: ['10', 'a', 'b'].map(missing) })
  assert.deepEqual(value('wrong-fields-two').findings, ['10', 'b'].map(missing))
  // One wrong field keeps its own code and is named as well, and the reads
  // after it are recorded.
  assert.deepEqual(value('wrong-field-one'), { fault: 'evaluation', step: 'end', code: 'MISSING_VALUE', findings: [missing('10')] })
  assert.match(runs['wrong-field-one'].trace, /^end -> terminated \/input\/order=\S+ \/input\/items\/0\/id=\S+ \/input\/items\/1\/id=\S+\n$/)
  assert.equal(runs['wrong-fields-none'].expected.status, 'returned')
  assert.deepEqual(value('wrong-fields-of-each-kind').findings.map(({ location, code }) => code + ' ' + location.split('/detail/object/')[1]),
    ['EXPECTED_BOOLEAN a/choose/when/from', 'MISSING_VALUE b/project/capture/k/from', 'EXPECTED_ARRAY b/project/source/from', 'MISSING_VALUE c/from'])
  assert.deepEqual(value('wrong-fields-in-two-members').findings.map(field => field.location),
    ['/steps/go/parallel/a/input/object/order/from', '/steps/go/parallel/b/input/object/message/from'])
  // A capture with a wrong field in it has no value. The body reads it
  // whole, beside the wrong field and below it, and adds nothing to the list.
  const capture = '/steps/end/return/object/detail/project/capture/'
  assert.deepEqual(value('wrong-fields-in-captures').findings.map(field => field.location), [capture + 'k/object/gone/from', capture + 'lost/from'])
  assert.deepEqual(value('wrong-field-in-one-capture'), { fault: 'evaluation', step: 'end', code: 'MISSING_VALUE',
    findings: [{ location: capture + 'lost/from', code: 'MISSING_VALUE' }] })
  assert.deepEqual(before('wrong-fields-three').value, value('wrong-fields-three'))
  // Plans of earlier versions stop at the first wrong field and report it alone.
  for (const version of ['1.0.0', '1.1.0'])
    assert.deepEqual(host(labelled('manyReads', version), { ...request, items: [] }).read().value,
      { fault: 'evaluation', step: 'end', code: 'MISSING_VALUE' })
})

test('a result without an edge ends the run at that step', () => {
  for (const [name, step] of [['no-edge-for-a-route', 'choose'], ['no-edge-for-an-error', 'go']]) {
    assert.deepEqual(runs[name].expected, { status: 'terminated', value: { fault: 'evaluation', step, code: 'MISSING_EDGE' }, ready: [] })
    assert.deepEqual(before(name), runs[name].expected)
  }
  // The step takes no edge, and its reads stay in the trace.
  assert.match(runs['no-edge-for-a-route'].trace, /\nchoose -> terminated \/steps\/classify\/output\/label=\S+\n$/)
  // A plan of an earlier version keeps the internal error.
  const old = host(labelled('callWithoutError', '1.1.0'))
  assert.throws(() => old.settle(old.claim(), { reason: 'expired' }, { classification: 'declared', code: 'declined' }), /^Error: MISSING_EDGE$/)
})

test('completion order changes neither the edge nor the result of a join', () => {
  const end = name => runs[name].expected.value
  assert.deepEqual(end('join-same-end-before-third'), end('join-same-end-after-third'))
  const [before, after] = ['join-error-before-third', 'join-error-after-third'].map(name => end(name).detail)
  assert.equal(before.code, after.code)
  // The report of the third member is honest about what had started.
  assert.deepEqual(before.value.slice(0, 2), after.value.slice(0, 2))
  assert.equal(before.value[2].kind, 'notStarted')
  assert.equal(after.value[2].kind, 'fault')
})

test('a stopped join lets fenced members before the failure finish and cancels the rest', () => {
  const plan = plans.requireAll
  const f = host(plan)
  const [a, b] = [f.claim(), f.claim()]
  for (const delivery of [a, b]) {
    f.append({ kind: 'uncertain', delivery })
    f.append({ kind: 'fencedNotStarted', delivery, evidence: 'sha256-' + '1'.repeat(64) })
  }
  const first = f.claim(f.read().ready[0], 2)
  const second = f.claim(f.read().ready[0], 2)
  const third = { ...second, attempt: 3 }
  f.append({ kind: 'uncertain', delivery: first })
  f.append({ kind: 'fencedNotStarted', delivery: first, evidence: 'sha256-' + '1'.repeat(64) })
  f.settle(second, { reason: 'x' }, { classification: 'declared', code: 'missing' })
  assert.deepEqual(f.read().ready.map(r => r.itemPath), [[0]])
  assert.throws(() => f.append({ kind: 'claimed', delivery: { ...third, delivery: 'late' } }), /JOIN_STOPPED/)
  f.settle(f.claim(undefined, 3), { ok: true })
  assert.equal(f.read().value.detail.code, 'missing')
  assert.deepEqual(replayHistory(f.history, f.admission, plan.plan).checkpoints.map(c => c.state.phase), ['completed', 'completed'])
})

// The reported problems, on the released contract with the version raised.
const base = readWorkflow(advanced)
const build = (steps, schemaVersion = '1.2.0') =>
  compilePlan(JSON.stringify({ ...base, schemaVersion, steps, start: Object.keys(steps)[0] }), planExample())
const call = (input, success, error) => ({ call: 'reviewer', input: { from: input }, success, error })
const ok = { return: { value: { result: 'ok' } } }
const declared = { code: 'unresolved', classification: 'declared' }
const input = { title: 't', requirements: [], done: false }

test('an error route, a failed loop and a shared handler can report what happened', () => {
  const handled = build({ pay: call('/input', 'ok', 'handle'), handle: { return: { from: '/steps/pay/outcome' } }, ok })
  let f = fixture(input, handled)
  f.settle(f.claim(), { reason: 'expired' }, declared)
  assert.deepEqual(f.read().value, { edge: 'error', code: 'unresolved', value: { reason: 'expired' } })

  const loop = build({ go: { ...call('/input', 'ok', 'after'), loop: { done: { from: '/state/done' }, maxIterations: 5 },
    exhausted: 'after' }, after: { return: { from: '/steps/go/outcome/value' } }, ok })
  f = fixture(input, loop)
  f.settle(f.claim(), { n: 1, done: false })
  f.settle(f.claim(), { n: 2, done: false })
  f.settle(f.claim(), {}, declared)
  assert.deepEqual(f.read().value, { state: { n: 2, done: false }, iterations: 2, error: {} })

  const shared = build({ a: call('/input', 'b', 'h'), b: call('/steps/a/output', 'ok', 'h'),
    h: { return: { object: { step: { from: '/entry/step' }, first: { from: '/steps/a/outcome/edge' } } } }, ok })
  f = fixture(input, shared)
  f.settle(f.claim(), {})
  f.settle(f.claim(), {}, declared)
  assert.deepEqual(f.read().value, { step: 'b', first: 'success' })
})

test('a provider fault on the coffee payment never becomes "declined"', () => {
  const doc = readWorkflow(readFileSync(new URL('../examples/workflows/coffee-shop.yaml', import.meta.url), 'utf8'))
  doc.schemaVersion = '1.2.0'
  for (const fault of [undefined, 'serviceFailed']) {
    if (fault) doc.steps.validatePayment.fault = fault
    const f = fixture({ order: 'A' }, compilePlan(JSON.stringify(doc), planExample()))
    f.settle(f.claim(), {}, { classification: 'permanent', code: 'DOWN' })
    const { value } = f.read()
    assert.deepEqual(value, fault ? { code: 'unavailable', value: { reason: 'unavailable' } } : { fault: 'permanent', code: 'DOWN' })
  }
})

test('earlier versions reject the new forms and need their own extension', () => {
  const old = steps => () => build(steps, '1.1.0')
  assert.throws(old({ a: call('/input', 'b', 'b'), b: { return: { from: '/steps/a/outcome' } } }), { code: 'INVALID_READ' })
  assert.throws(old({ a: call('/input', 'b', 'b'), b: { return: { from: '/entry' } } }), { code: 'INVALID_READ' })
  assert.throws(old({ a: { ...call('/input', 'ok', 'ok'), fault: 'ok' }, ok }), { code: 'INVALID_WORKFLOW' })
  assert.throws(old({ a: { route: { from: '/input' }, cases: { x: 'ok' }, else: 'ok' }, ok }), { code: 'INVALID_WORKFLOW' })

  const guarantee = effects => ({ interaction: 'requestReply', effects, cancellation: 'cooperative', idempotency: 'keyed' })
  const engine = version => ({ schemaVersion: '1.0.0', profiles: { core: '1.0.0' }, extensions: { 'org.sops.workflow': version },
    guarantees: ['read', 'write'].map(guarantee) })
  const required = { schemaVersion: '1.0.0', profiles: {}, extensions: {}, revision: plans.support.revision }
  assert.throws(() => checkProfiles(plans.support, engine('1.1.0'), required), /EXTENSION_MISMATCH/)
  assert.deepEqual(checkProfiles(plans.support, engine('1.2.0'), required), ['core'])
})

test('views show every case and the sources of an entry record', () => {
  const { control, lineage } = views(workflowGraph(readWorkflow(source)))
  assert.match(control, /s_choose -->\|"case refund"\| s_refund/)
  assert.match(control, /s_refund -->\|"fault"\| s_unresolved/)
  assert.match(lineage, /s_refund -->\|"outcome.code"\| s_refused/)
  assert.match(lineage, /s_answer -->\|"entry.step"\| s_unresolved/)
  assert.ok(views(workflowGraph(document(documents.routeInput))).control.includes('"case "'))
})
