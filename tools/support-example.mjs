// The 1.2.0 example and its vectors. See docs/outcomes.md.
// node tools/support-example.mjs writes the lock, the plan and the vectors.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fixture } from './advanced-example.mjs'
import { catalogDigest, compilePlan, digest } from './plan.mjs'
import { planExample } from './plan-example.mjs'
import { readWorkflow } from './workflow.mjs'
import { renderTrace, trace } from './trace.mjs'

const at = path => new URL('../' + path, import.meta.url)
const read = path => readFileSync(at(path), 'utf8')
export const source = read('examples/support/workflow.yaml')

function dependencies() {
  const bytes = readFileSync(at('examples/support/payloads.json'))
  const id = JSON.parse(bytes).$id
  return { lock: { lockVersion: '1.0.0', entry: 'org.example.support', resources: [{ alias: 'org.example.support',
    id, retrieval: id, dialect: 'https://json-schema.org/draft/2020-12/schema', version: '1.0.0', imports: [],
    integrity: 'sha256-' + createHash('sha256').update(bytes).digest('hex') }] },
  catalogIntegrity: catalogDigest(JSON.parse(read('examples/support/catalog.json'))) }
}

export const deps = () => planExample('support')
export const input = { order: 'A1', amount: 3, message: 'Please help', items: [{ id: 1 }, { id: 2 }, { id: 3 }] }
export const host = (bundle, data = input, options) =>
  fixture(data, bundle, digest('support deployment'), { sources: deps().sources, ...options })

const from = pointer => ({ from: pointer })
const literal = value => ({ value })
const object = fields => ({ object: fields })
const schema = name => ({ $ref: 'https://schemas.example.org/support/' + name + '/1' })
// Ends the run with one value, so a vector shows exactly what a step can read.
const show = (result, detail) => ({ return: object({ result: literal(result), detail }) })
const failed = { fail: 'unresolved', payload: object({ step: from('/entry/step'), edge: from('/entry/edge') }) }

// Reuse the example's contract, slots and lock with other steps.
export function document(steps, start = Object.keys(steps)[0]) {
  const doc = readWorkflow(source)
  const slots = { inspect: ['desk', 'inspect'], advance: ['desk', 'advance'] }
  for (const [slot, [name, operation]] of Object.entries(slots))
    doc.requires[slot] = { contract: 'https://contracts.example.org/support/' + name + '/1', operation }
  const text = JSON.stringify(steps)
  for (const slot of Object.keys(doc.requires)) if (!text.includes('"call":"' + slot + '"')) delete doc.requires[slot]
  return { ...doc, start, steps }
}

const refund = { call: 'payments', input: object({ order: from('/input/order'), amount: from('/input/amount') }) }
const classify = { call: 'triage', input: object({ message: from('/input/message') }) }
const inspect = (join, maxConcurrency = 2) => ({ call: 'inspect', input: from('/input/items'),
  map: { item: schema('item'), join, maxConcurrency } })
const advance = maxIterations => ({ call: 'advance', input: literal({ n: 0, done: false }),
  loop: { done: from('/state/done'), maxIterations } })
const wait = { wait: { source: 'https://example.org/events', type: 'message.labelled', correlation: from('/input/order'),
  reply: schema('label'), timeoutMs: 100 } }
const approval = { approval: { subject: from('/input'), permission: 'approve', timeoutMs: 100 } }
const item = index => from('/input/items/' + index + '/id')
const all = (labels, target) => Object.fromEntries(labels.map(label => [label, target]))
const outcome = step => show('outcome', from('/steps/' + step + '/outcome'))
const label = { from: '/steps/classify/output/label' }
const routed = cases => ({ classify: { ...classify, success: 'choose', error: 'failed' }, choose: { route: label, ...cases },
  a: show('a', from('/entry')), b: show('b', from('/entry')), failed })

// Every step form followed by one step that returns its outcome.
export const documents = {
  call: { go: { ...refund, ...all(['success', 'error', 'fault'], 'end') }, end: outcome('go') },
  callWithoutFault: { go: { ...refund, ...all(['success', 'error'], 'end') }, end: outcome('go') },
  loop: { go: { ...advance(2), ...all(['success', 'error', 'fault', 'exhausted'], 'end') }, end: outcome('go') },
  requireAll: { go: { ...inspect('requireAll'), ...all(['success', 'error', 'fault'], 'end') }, end: outcome('go') },
  requireAllWithoutFault: { go: { ...inspect('requireAll'), ...all(['success', 'error'], 'end') }, end: show('ended', from('/entry/edge')) },
  collect: { go: { ...inspect('collect'), ...all(['success', 'error', 'fault'], 'end') }, end: outcome('go') },
  parallel: { go: { parallel: { b: classify, a: refund }, join: 'requireAll', maxConcurrency: 2,
    ...all(['success', 'error', 'fault'], 'end') }, end: outcome('go') },
  wait: { go: { ...wait, ...all(['received', 'timeout'], 'end') }, end: outcome('go') },
  approval: { go: { ...approval, ...all(['approved', 'rejected', 'timeout'], 'end') }, end: outcome('go') },
  decide: { go: { decide: literal(true), then: 'end', else: 'other' }, end: outcome('go'), other: show('other', literal(null)) },
  decideElse: { go: { decide: literal(false), then: 'other', else: 'end' }, end: outcome('go'), other: show('other', literal(null)) },
  aggregate: { list: { ...inspect('requireAll'), success: 'go', error: 'failed' },
    go: { aggregate: { state: schema('finding'), seed: literal({ ok: false }), combine: from('/item') },
      input: from('/steps/list/output'), success: 'end' }, end: outcome('go'), failed },
  route: routed({ cases: { refund: 'a' }, else: 'b' }),
  routeCovered: routed({ cases: { refund: 'a', question: 'b', complaint: 'b' } }),
  routeUntyped: { go: { ...inspect('collect'), success: 'choose', error: 'failed' },
    choose: { route: from('/steps/go/output/0/kind'), cases: { success: 'a' }, else: 'b' },
    a: show('a', from('/entry')), b: show('b', from('/entry')), failed },
  routeInput: { choose: { route: { choose: { when: literal(true), then: from('/input/message'), else: from('/input/order') } },
    cases: { 'a/b~c': 'a', '': 'b', É: 'a' }, else: 'b' }, a: show('a', from('/entry')), b: show('b', from('/entry')) },
  routeNumber: { choose: { route: from('/input/items/0/id'), cases: { 1: 'a' }, else: 'b' },
    a: show('a', from('/entry')), b: show('b', from('/entry')) },
  sharedHandler: { first: { ...refund, success: 'second', error: 'handler' }, second: { ...classify, success: 'done', error: 'handler' },
    done: show('done', literal(null)), handler: { route: from('/entry/step'), cases: { first: 'a', second: 'b' } },
    a: show('refund failed', from('/steps/first/outcome/value/reason')), b: show('triage failed', from('/entry')) },
  edgeRoute: { go: { ...refund, ...all(['success', 'error', 'fault'], 'choose') },
    choose: { route: from('/steps/go/outcome/edge'), cases: { success: 'done', error: 'a', fault: 'b' } },
    done: show('done', literal(null)), a: show('declared', from('/steps/go/outcome/code')), b: show('fault', from('/steps/go/outcome/code')) },
  // Reads that depend on the data. The keys are not written in canonical order.
  manyReads: { end: show('read', object({ b: item(1), a: item(0), 10: item(2), 2: from('/input/order') })) },
  wrongKinds: { end: show('read', object({ c: item(5), b: { project: { source: item(0), capture: { k: item(6) }, body: from('/item') } },
    a: { choose: { when: item(0), then: literal(1), else: item(7) } } })) },
  // A capture with a wrong field in it, one that is absent, and a body that
  // reads them whole, beside the wrong field and below it.
  wrongInside: { end: show('read', { project: { source: from('/input/items'),
    capture: { k: object({ gone: from('/input/items/5'), here: from('/input/order') }), lost: from('/input/items/6') },
    body: object({ all: from('/capture/k'), here: from('/capture/k/here'), below: from('/capture/k/gone/id'),
      beyond: from('/capture/lost/id'), id: from('/item/id') }) } }) },
  wrongMembers: { go: { parallel: { b: { call: 'triage', input: object({ message: item(9) }) },
    a: { call: 'payments', input: object({ order: item(8), amount: from('/input/amount') }) } }, join: 'requireAll', maxConcurrency: 2,
  ...all(['success', 'error', 'fault'], 'end') }, end: outcome('go') }
}

// A changed document and the code that rejects it.
const reject = (steps, error) => ({ document: document(steps), error })
export const rejections = {
  'entry-in-start': reject({ go: show('x', from('/entry/step')) }, 'ENTRY_UNAVAILABLE'),
  'outcome-not-on-every-path': reject({ choose: { decide: literal(true), then: 'go', else: 'end' },
    go: { ...refund, success: 'end', error: 'end' }, end: outcome('go') }, 'OUTCOME_UNAVAILABLE'),
  'output-after-error': reject({ go: { ...refund, success: 'end', error: 'end' }, end: show('x', from('/steps/go/output')) },
    'OUTPUT_UNAVAILABLE'),
  'fault-on-wait': reject({ go: { ...wait, ...all(['received', 'timeout', 'fault'], 'end') }, end: outcome('go') }, 'INVALID_WORKFLOW'),
  'case-outside-enum': reject(routed({ cases: { refund: 'a', refunds: 'b' }, else: 'b' }), 'UNKNOWN_CASE'),
  'case-outside-step-names': reject({ ...documents.sharedHandler, handler: { route: from('/entry/step'),
    cases: { first: 'a', other: 'b' }, else: 'b' } }, 'UNKNOWN_CASE'),
  'else-required': reject(routed({ cases: { refund: 'a', question: 'b' } }), 'INCOMPLETE_ROUTE'),
  'else-required-for-open-text': reject({ go: { route: from('/input/message'), cases: { x: 'end' } }, end: show('x', literal(1)) },
    'INCOMPLETE_ROUTE'),
  'binding-as-target': reject(routed({ cases: { refund: from('/input/message') }, else: 'b' }), 'INVALID_WORKFLOW'),
  'binding-as-map': reject(routed({ cases: from('/input/message'), else: 'b' }), 'INVALID_WORKFLOW')
}

const reason = text => ({ reason: text })
const declared = code => ({ classification: 'declared', code })
const fault = (classification = 'permanent', code = 'BROKEN') => ({ classification, code })
const receipt = { receipt: 'R1' }

// Drive one run. `settle` and `fence` name the open delivery by its position.
function play(bundle, script, data) {
  const f = host(bundle, data)
  const open = new Map()
  function claim(attempt) {
    const delivery = f.claim(undefined, attempt)
    open.set(delivery.itemPath.at(-1) ?? 0, delivery)
  }
  script({ claim, signal: fields => f.signal(fields, () => true),
    settle: (position, value, failure) => f.settle(open.get(position), value, failure),
    answer(value, failure) {
      claim()
      f.settle([...open.values()].at(-1), value, failure)
      open.clear()
    },
    fence(position) {
      const delivery = open.get(position)
      f.append({ kind: 'uncertain', delivery })
      f.append({ kind: 'fencedNotStarted', delivery, evidence: digest('synthetic fence') })
    } })
  return f.finish()
}

const reply = { kind: 'reply', source: 'https://example.org/events', type: 'message.labelled', correlation: 'A1',
  value: { label: 'refund' } }
const decision = kind => ({ kind, actor: 'alice', permission: 'approve', subject: digest(input) })
const timeout = { kind: 'timeout', elapsedMs: 100 }
const found = { ok: true }
// The first member declares an error and the third would fail. Only the order differs.
const early = h => { h.claim(); h.claim(); h.settle(0, reason('x'), declared('damaged')); h.settle(1, found) }
const late = h => {
  h.claim(); h.claim(); h.settle(1, found); h.claim()
  h.settle(0, reason('x'), declared('damaged')); h.settle(2, {}, fault())
}
// The first member was provably not started, so it runs again after the second failed.
const retried = h => {
  h.claim(); h.claim(); h.fence(0); h.settle(1, reason('y'), declared('missing')); h.claim(2)
  h.settle(0, reason('x'), declared('damaged'))
}
const provider = ['refused', 'invalidOutput', 'transient', 'permanent']

const scripts = {
  success: ['call', h => h.answer(receipt)],
  error: ['call', h => h.answer(reason('expired'), declared('declined'))],
  ...Object.fromEntries(provider.flatMap(kind => [['fault-' + kind, ['call', h => h.answer({}, fault(kind))]],
    ['no-fault-edge-' + kind, ['callWithoutFault', h => h.answer({}, fault(kind))]]])),
  'loop-success': ['loop', h => h.answer({ n: 1, done: true })],
  'loop-error-after-one': ['loop', h => { h.answer({ n: 1, done: false }); h.answer(reason('stuck'), declared('blocked')) }],
  'loop-fault-at-once': ['loop', h => h.answer({}, fault('transient'))],
  exhausted: ['loop', h => { h.answer({ n: 1, done: false }); h.answer({ n: 2, done: false }) }],
  'join-error-before-third': ['requireAll', early],
  'join-error-after-third': ['requireAll', late],
  'join-same-end-before-third': ['requireAllWithoutFault', early],
  'join-same-end-after-third': ['requireAllWithoutFault', late],
  'join-retry-below-failure': ['requireAll', retried],
  'join-fault-first': ['requireAll', h => { h.claim(); h.claim(); h.settle(1, reason('x'), declared('damaged')); h.settle(0, {}, fault()) }],
  'collect-fault': ['collect', h => { h.claim(); h.claim(); h.settle(0, reason('x'), declared('damaged')); h.settle(1, {}, fault()) }],
  'collect-success': ['collect', h => { h.answer(found); h.answer(reason('x'), declared('damaged')); h.answer(found) }],
  'parallel-error': ['parallel', h => { h.claim(); h.claim(); h.settle(1, { label: 'refund' }); h.settle(0, reason('expired'), declared('declined')) }],
  received: ['wait', h => h.signal(reply)],
  'wait-timeout': ['wait', h => h.signal(timeout)],
  approved: ['approval', h => h.signal(decision('approved'))],
  rejected: ['approval', h => h.signal(decision('rejected'))],
  then: ['decide', () => {}],
  else: ['decideElse', () => {}],
  aggregate: ['aggregate', h => { h.answer(found); h.answer(found); h.answer(found) }],
  'route-matched': ['route', h => h.answer({ label: 'refund' })],
  'route-else': ['route', h => h.answer({ label: 'question' })],
  'route-covered': ['routeCovered', h => h.answer({ label: 'complaint' })],
  'route-exact-key': ['routeInput', () => {}, { ...input, message: 'a/b~c' }],
  'route-empty-key': ['routeInput', () => {}, { ...input, message: '' }],
  'route-no-normalization': ['routeInput', () => {}, { ...input, message: 'E\u0301' }],
  'route-by-kind': ['routeUntyped', h => { h.answer(found); h.answer(found); h.answer(found) }],
  'route-number': ['routeNumber', () => {}],
  'route-missing-value': ['routeUntyped', () => {}, { ...input, items: [] }],
  'route-by-edge': ['edgeRoute', h => h.answer(reason('expired'), declared('declined'))],
  'shared-handler-first': ['sharedHandler', h => h.answer(reason('expired'), declared('declined'))],
  'shared-handler-second': ['sharedHandler', h => { h.answer(receipt); h.answer(reason('blurred'), declared('unreadable')) }],
  'support-refund-declined': ['support', h => {
    h.answer({ label: 'refund' }); h.answer(reason('expired'), declared('declined')); h.answer({ ticket: 'T1' }) }],
  'support-refund-fault': ['support', h => { h.answer({ label: 'refund' }); h.answer({}, fault('transient')) }],
  'wrong-fields-three': ['manyReads', () => {}, { ...input, items: [] }],
  'wrong-fields-two': ['manyReads', () => {}, { ...input, items: [{ id: 1 }] }],
  'wrong-field-one': ['manyReads', () => {}, { ...input, items: [{ id: 1 }, { id: 2 }] }],
  'wrong-fields-none': ['manyReads', () => {}],
  'wrong-fields-of-each-kind': ['wrongKinds', () => {}],
  'wrong-fields-in-two-members': ['wrongMembers', () => {}],
  'wrong-fields-in-captures': ['wrongInside', () => {}],
  'wrong-field-in-one-capture': ['wrongInside', () => {}, { ...input, items: Array.from({ length: 6 }, (_, id) => ({ id })) }],
  'no-edge-for-a-route': ['routeWithoutElse', h => h.answer({ label: 'question' })],
  'no-edge-for-an-error': ['callWithoutError', h => h.answer(reason('expired'), declared('declined'))]
}

// A plan that no compiler gives, because one step lacks an edge.
function without(bundle, step, edge) {
  const plan = structuredClone(bundle.plan)
  delete plan.nodes.find(node => node.id === step)[edge]
  return { ...bundle, plan, revision: digest(plan) }
}

export function vectors() {
  const locked = deps()
  const plans = Object.fromEntries(Object.entries(documents).map(([name, steps]) =>
    [name, compilePlan(JSON.stringify(document(steps)), locked)]))
  plans.support = compilePlan(source, locked)
  plans.routeWithoutElse = without(plans.route, 'choose', 'else')
  plans.callWithoutError = without(plans.call, 'go', 'error')
  const runs = Object.fromEntries(Object.entries(scripts).map(([name, [plan, script, data]]) => {
    const run = play(plans[plan], script, data)
    const { events, ...admission } = run.history
    const bytes = new Map(Object.entries(run.payloads).map(([k, v]) => [k, Buffer.from(v)]))
    return [name, { plan, ...run, trace: renderTrace(trace(host(plans[plan]).fold, run.history, admission, bytes)) }]
  }))
  return { plans, runs, rejections }
}

if (import.meta.main) {
  const save = (path, value) => writeFileSync(at(path), JSON.stringify(value, null, 2) + '\n')
  save('examples/support/dependencies.json', dependencies())
  save('examples/support/plan.json', compilePlan(source, deps()))
  save('conformance/outcomes.json', vectors())
}
