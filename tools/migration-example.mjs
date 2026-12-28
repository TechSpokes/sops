// The migration vectors. See docs/migration.md.
// node tools/migration-example.mjs writes them.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fixture } from './advanced-example.mjs'
import { checkMigration, migrate } from './migrate.mjs'
import { deps, document, order } from './orders-example.mjs'
import { compilePlan, digest } from './plan.mjs'
import { planExample } from './plan-example.mjs'
import { readWorkflow } from './workflow.mjs'

const from = pointer => ({ from: pointer })
const literal = value => ({ value })
const notify = amount => ({ call: 'desk', input: { object: { order: from('/input/order'), amount } }, success: 'charge', fault: 'unavailable' })
const first = {
  notify: notify(literal(1)),
  charge: { call: 'payments', input: from('/input'), success: 'pick', error: 'pick', fault: 'unavailable' },
  pick: { route: from('/entry/edge'), cases: { success: 'done' }, else: 'other' },
  done: { return: { object: { receipt: from('/steps/charge/outcome/edge') } } },
  other: { return: literal({ receipt: 'other' }) },
  unavailable: { fail: 'unavailable', payload: { object: { step: from('/entry/step'), code: from('/entry/code') } } }
}
const change = edit => {
  const steps = structuredClone(first)
  edit(steps)
  return steps
}
const extra = success => ({ call: 'desk', input: from('/input'), success, fault: 'unavailable' })

// Every variant is one change to the first revision.
export const variants = {
  first,
  'step-added-after': change(steps => { steps.done = extra('last'); steps.last = first.done }),
  'route-case-added': change(steps => { steps.pick.cases.error = 'failed'; steps.failed = { return: literal({ receipt: 'failed' }) } }),
  'completed-step-replaced': change(steps => { steps.notify = { ...first.notify, call: 'payments', error: 'other' } }),
  'completed-binding-changed': change(steps => { steps.notify = notify(from('/input/amount')) }),
  'completed-literal-changed': change(steps => { steps.notify = notify(literal(2)) }),
  'taken-edge-changed': change(steps => { steps.notify.success = 'again'; steps.again = extra('charge') }),
  'open-input-changed': change(steps => { steps.charge.input = { object: { order: from('/input/order'), amount: literal(7) } } })
}
export const plans = () => {
  const locked = deps()
  return Object.fromEntries(Object.entries(variants).map(([name, steps]) => [name, compilePlan(JSON.stringify(document(steps)), locked)]))
}

// Steps in progress. The first of each group is where the run starts, and the
// others are one change to it.
const desk = { call: 'desk', input: from('/input') }
const parallel = (join, maxConcurrency, b = desk, second = 'b') => ({
  go: { parallel: { a: desk, [second]: b }, join, maxConcurrency, success: 'end', fault: 'unavailable' },
  end: { return: literal({ receipt: 'done' }) }, unavailable: first.unavailable })
// A charge and a notice after a first step. A declined charge stops the
// join only if it requires all members.
const charged = join => ({ notify: { ...desk, success: 'go', fault: 'unavailable' },
  go: { parallel: { a: { call: 'payments', input: from('/input') }, b: desk }, join, maxConcurrency: 1, success: 'end',
    ...(join === 'requireAll' && { error: 'end' }), fault: 'unavailable' },
  end: { return: literal({ receipt: 'done' }) }, unavailable: first.unavailable })
const approval = (subject, permission = 'approve') => ({ go: { approval: { subject, permission, timeoutMs: 100 }, approved: 'end', rejected: 'end', timeout: 'end' },
  end: { return: literal({ receipt: 'done' }) } })
const pure = than => ({ go: { call: 'integerAtLeast', input: { object: { value: from('/input/amount'), than: literal(than) } }, success: 'which' },
  which: { decide: from('/steps/go/output/result'), then: 'send', else: 'other' },
  send: { ...desk, success: 'end', fault: 'unavailable' }, end: { return: literal({ receipt: 'done' }) }, other: first.other, unavailable: first.unavailable })
const open = {
  parallel: [f => { f.claim(); f.claim() }, { start: parallel('requireAll', 2), 'more-at-once': parallel('requireAll', 3),
    'fewer-at-once': parallel('requireAll', 1), 'other-join': parallel('collect', 2),
    'other-member': parallel('requireAll', 2, { ...desk, input: { object: { order: from('/input/order'), amount: literal(7) } } }),
    // The name of a member is part of its request.
    'other-name': parallel('requireAll', 2, desk, 'c') }],
  'parallel-due': [() => {}, { start: parallel('requireAll', 2), 'other-name': parallel('requireAll', 2, desk, 'c') }],
  // The new plan refuses the claim of `b`, because its join has stopped. The
  // difference is at the join and not at the first step of the run.
  'claim-after-error': [f => {
    f.settle(f.claim(), { ticket: 'T1' })
    f.settle(f.claim(), { reason: 'no funds' }, { classification: 'declared', code: 'declined' })
    f.claim()
  }, { start: charged('collect'), 'require-all': charged('requireAll') }],
  approval: [f => f.claim(), { start: approval(from('/input')), 'other-subject': approval(from('/input/order')), 'other-permission': approval(from('/input'), 'sign') }],
  'approval-due': [() => {}, { start: approval(from('/input')), 'other-subject': approval(from('/input/order')) }],
  check: [f => f.claim(), { start: pure(30), 'same-answer': pure(29), 'other-answer': pure(31) }]
}

const deployments = { old: digest('old deployment'), new: digest('new deployment') }
const text = payloads => Object.fromEntries([...payloads].map(([key, bytes]) => [key, bytes.toString()]))
const copy = ({ history, admission, payloads }) => structuredClone({ history, admission, payloads: text(payloads) })

// `charging` has one completed and one open call. `charge` is due in `notified`.
function positions(bundle, sources, record) {
  const start = () => fixture(order, bundle, deployments.old, { sources, record })
  const notified = start()
  notified.settle(notified.claim(), { ticket: 'T1' })
  const charging = start()
  charging.settle(charging.claim(), { ticket: 'T1' })
  charging.claim()
  const stopping = start()
  stopping.claim()
  stopping.append({ kind: 'cancelRequested' })
  const closed = start()
  closed.settle(closed.claim(), {}, { classification: 'permanent', code: 'DOWN' })
  closed.finish()
  return { notified, charging, stopping, closed }
}

export function vectors() {
  const { sources } = deps()
  const compiled = plans()
  const cases = []
  function add(position, to, record = false) {
    const run = positions(compiled.first, sources, record)[position]
    cases.push({ name: [position, to, ...(record ? ['recorded'] : [])].join(' '), from: 'first', to, ...copy(run),
      expected: checkMigration(run.history, run.admission, compiled.first, compiled[to], { payloads: run.payloads, sources }) })
  }
  for (const to of Object.keys(variants)) add('charging', to)
  for (const to of Object.keys(variants).slice(1)) add('charging', to, true)
  // The call is due and was never claimed, so its input may still change.
  add('notified', 'open-input-changed')
  add('stopping', 'step-added-after')
  add('closed', 'step-added-after')

  for (const [group, [script, steps]] of Object.entries(open)) {
    const names = Object.keys(steps)
    for (const name of names) compiled[group + ' ' + name] = compilePlan(JSON.stringify(document(steps[name])), deps())
    const run = fixture(order, compiled[group + ' start'], deployments.old, { sources })
    script(run)
    for (const name of names.slice(1)) {
      const [source, to] = [group + ' start', group + ' ' + name]
      cases.push({ name: to, from: source, to, ...copy(run),
        expected: checkMigration(run.history, run.admission, compiled[source], compiled[to], { payloads: run.payloads, sources }) })
    }
  }
  const versions = versionCases()
  Object.assign(compiled, versions.plans)
  cases.push(...versions.cases, ...relocked(compiled.first))
  return { plans: compiled, cases, moved: moved(positions(compiled.first, sources, true).charging, compiled, sources) }
}

// A map in progress, moved from 1.1.0 to 1.2.0. Join failures are
// chosen differently there, see docs/outcomes.md.
function versionCases() {
  const example = planExample()
  const { sources } = example
  const text = readFileSync(new URL('../examples/workflows/advanced.yaml', import.meta.url), 'utf8')
  const versions = ['1.1.0', '1.2.0'].map(version => {
    const doc = { ...readWorkflow(text), schemaVersion: version }
    doc.steps.review.map = { ...doc.steps.review.map, join: 'requireAll', maxConcurrency: 3 }
    doc.steps.review.error = 'unresolved'
    return compilePlan(JSON.stringify(doc), example)
  })
  const input = { title: 'batch', requirements: [{}, {}, {}], confirm: true }
  const down = { classification: 'permanent', code: 'DOWN' }
  const scripts = {
    'join without a failure to 1.2.0': f => { f.claim(); f.settle(f.claim(), {}) },
    'join stopped by a failure to 1.2.0': f => {
      const [, second] = [f.claim(), f.claim(), f.claim()]
      f.settle(second, {}, down)
    },
    // The first member was fenced and is claimed again after the second has
    // failed. In 1.2.0 the join has stopped from the second member on, in
    // 1.1.0 for all, so only the 1.1.0 plan refuses that claim. Join and
    // calls are the same, and the verdict is the code of the replay.
    'claim below a failure to 1.1.0': f => {
      const [first, second] = [f.claim(), f.claim()]
      f.append({ kind: 'uncertain', delivery: first })
      f.append({ kind: 'fencedNotStarted', delivery: first, evidence: f.store({ fenced: first.delivery }) })
      f.settle(second, {}, down)
      f.claim(f.read().ready[0], 2)
    }
  }
  const named = { 'advanced 1.1.0': versions[0], 'advanced 1.2.0': versions[1] }
  const cases = Object.entries(scripts).map(([name, script]) => {
    const to = 'advanced ' + name.slice(-5)
    const from = Object.keys(named).find(other => other !== to)
    const run = fixture(input, named[from], deployments.old, { sources })
    script(run)
    return { name, from, to, ...copy(run),
      expected: checkMigration(run.history, run.admission, named[from], named[to], { payloads: run.payloads, sources }) }
  })
  return { plans: named, cases }
}

// The same workflow under a lock where one schema has other content. The case
// holds the plan and the new bytes.
function relocked(bundle) {
  const locked = deps()
  const { sources } = locked
  const [entry] = locked.lock.resources
  const edits = {
    'schema of the open call changed': defs => { defs.receipt.properties.receipt = { type: 'string', maxLength: 5 } },
    'schema of the caller changed': defs => { defs.confirmation.properties.receipt = { type: 'string', maxLength: 5 } },
    'unrelated schema changed': defs => { defs.notice.description = 'No longer used by an open call' },
    // The check reads the text of a schema, so no keyword is refused here.
    'format added to the schema of the caller': defs => { defs.confirmation.properties.receipt = { type: 'string', format: 'date' } }
  }
  return Object.entries(edits).map(([name, edit]) => {
    const file = JSON.parse(sources.get(entry.retrieval))
    edit(file.$defs)
    const text = JSON.stringify(file)
    const lock = structuredClone(locked.lock)
    lock.resources[0].integrity = 'sha256-' + createHash('sha256').update(text).digest('hex')
    const newSources = new Map([...sources, [entry.retrieval, Buffer.from(text)]])
    const to = compilePlan(JSON.stringify(document(first)), { ...locked, lock, sources: newSources })
    const run = positions(bundle, sources, false).charging
    return { name, from: 'first', plan: to, resources: { [entry.retrieval]: text }, ...copy(run),
      expected: checkMigration(run.history, run.admission, bundle, to, { payloads: run.payloads, sources, newSources }) }
  })
}

// Move a run with an open call and finish it under the new plan.
function moved(run, compiled, sources) {
  const to = 'step-added-after'
  const { proof, digest } = checkMigration(run.history, run.admission, compiled.first, compiled[to], { payloads: run.payloads, sources })
  const { history, admission } = migrate(run.history, run.admission, { to: proof.to, deployment: deployments.new, proof: digest })
  const next = fixture(order, compiled[to], deployments.new, { record: true, sources, resume: { history, admission, payloads: run.payloads } })
  // The answer to the call that was open during the move.
  next.settle(run.history.events.findLast(event => event.kind === 'claimed').delivery, { receipt: 'R1' })
  next.settle(next.claim(), { ticket: 'T2' })
  return { from: 'first', to, proof, admission, ...next.finish() }
}

if (import.meta.main)
  writeFileSync(new URL('../conformance/migrations.json', import.meta.url), JSON.stringify(vectors(), null, 2) + '\n')
