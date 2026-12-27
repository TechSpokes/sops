// The migration vectors. See docs/migration.md.
// node tools/migration-example.mjs writes them.
import { writeFileSync } from 'node:fs'
import { fixture } from './advanced-example.mjs'
import { checkMigration, migrate } from './migrate.mjs'
import { deps, document, order } from './orders-example.mjs'
import { compilePlan, digest } from './plan.mjs'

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

  return { plans: compiled, cases, moved: moved(positions(compiled.first, sources, true).charging, compiled, sources) }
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
