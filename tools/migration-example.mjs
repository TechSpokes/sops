// The migration vectors. See docs/migration.md.
// node tools/migration-example.mjs writes them.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fixture } from './advanced-example.mjs'
import { advancedReplay } from './advanced.mjs'
import { admitDeployment, deployment as started, hostTree, slotBindings } from './children-example.mjs'
import { auditChild, startedBy } from './children.mjs'
import { auditMigrations, checkMigration, migrate } from './migrate.mjs'
import { deps, document, order, review, source } from './orders-example.mjs'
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
  approval: [f => f.claim(), { start: approval(from('/input')), 'other-subject': approval(from('/input/order')), 'other-permission': approval(from('/input'), 'sign') }],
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
  // `moving` names the deployment of the move and says how it differs.
  function add(position, to, record = false, [label, deployment] = []) {
    const run = positions(compiled.first, sources, record)[position]
    cases.push({ name: [position, to, ...(record ? ['recorded'] : [])].join(' ') + (label ? ', ' + label : ''), from: 'first', to,
      ...(deployment && { deployment }), ...copy(run),
      expected: checkMigration(run.history, run.admission, compiled.first, compiled[to], { payloads: run.payloads, sources, deployment }) })
  }
  // One case for each verdict, and four for a changed call: a completed
  // call that is replaced, another input of the open call, another name of
  // a member and another permission of an approval.
  for (const to of ['first', 'step-added-after', 'completed-step-replaced', 'taken-edge-changed', 'open-input-changed']) add('charging', to)
  add('stopping', 'step-added-after')
  add('closed', 'step-added-after')
  const kept = { parallel: ['fewer-at-once', 'other-join', 'other-name'], approval: ['other-permission'], check: ['other-answer'] }
  for (const [group, names] of Object.entries(kept)) {
    const [script, steps] = open[group]
    for (const name of ['start', ...names]) compiled[group + ' ' + name] = compilePlan(JSON.stringify(document(steps[name])), deps())
    const run = fixture(order, compiled[group + ' start'], deployments.old, { sources })
    script(run)
    for (const name of names) {
      const [source, to] = [group + ' start', group + ' ' + name]
      cases.push({ name: to, from: source, to, ...copy(run),
        expected: checkMigration(run.history, run.admission, compiled[source], compiled[to], { payloads: run.payloads, sources }) })
    }
  }
  const versions = versionCases()
  Object.assign(compiled, versions.plans)
  cases.push(...versions.cases, ...relocked(compiled.first))
  const tree = treeVectors()
  Object.assign(compiled, tree.plans)
  cases.push(...tree.cases)
  const finished = moved(positions(compiled.first, sources, true).charging, compiled, sources)
  // Only the plans that a case, the finished run or a tree names.
  const used = new Set([...cases.flatMap(({ from, to }) => [from, to]), finished.from, finished.to, ...Object.keys(tree.plans)])
  return { plans: Object.fromEntries(Object.entries(compiled).filter(([name]) => used.has(name))), cases, moved: finished, trees: tree.trees }
}

// ---- Runs that call each other. See "Runs that call each other" in
// docs/migration.md.
const corrected = digest('corrected orders deployment')
const told = digest('orders deployment for the plan that tells the desk')
const rebound = digest('orders deployment with another provider for the payments')
const small = { order: 'A1', amount: 30 }
const large = { order: 'A1', amount: 300 }
const second = { order: 'A2', amount: 300 }
function treeVectors() {
  const locked = deps()
  const { sources } = locked
  const edited = (text, change) => {
    const doc = readWorkflow(text)
    change(doc)
    return compilePlan(JSON.stringify(doc), locked)
  }
  const item = locked.catalog.find(op => op.operation === 'review').input
  const reviews = success => ({
    go: { call: 'review', input: literal([large, second]), map: { item, join: 'collect', maxConcurrency: 2 }, success, fault: 'unavailable' },
    end: { return: literal({ receipt: 'done' }) }, unavailable: first.unavailable })
  const plans = {
    orders: compilePlan(source, locked),
    review: compilePlan(review, locked),
    // The desk is told after the charge. A run that waits for its review
    // has not reached that.
    'orders told': edited(source, doc => {
      doc.requires.desk = { contract: 'https://contracts.example.org/orders/desk/1', operation: 'notify' }
      doc.steps.charge.success = 'tell'
      doc.steps.tell = { call: 'desk', input: from('/input'), success: 'placed', fault: 'unavailable' }
    }),
    // Another reason for a rejection. The contract stays.
    'review reworded': edited(review, doc => { doc.steps.rejected.payload = literal({ reason: 'rejected after a second look' }) }),
    // Two orders are reviewed at the same time.
    'two reviews': compilePlan(JSON.stringify(document(reviews('end'))), locked),
    // The desk is told after both reviews.
    'two reviews told': compilePlan(JSON.stringify(document({ ...reviews('tell'),
      tell: { call: 'desk', input: from('/input'), success: 'end', fault: 'unavailable' } })), locked)
  }
  // The workflow that each deployment binds to the slot `review`. The
  // second one binds what the first one does. The last one has another
  // provider for the payments. Every other slot has the provider of its
  // name.
  const bound = { [started]: { review: 'review' }, [told]: { review: 'review' }, [corrected]: { review: 'review reworded' }, [rebound]: { review: 'review' } }
  const providers = { [rebound]: { payments: 'payments two' } }
  const workflows = Object.fromEntries(Object.entries(bound).map(([deployment, slots]) =>
    [deployment, Object.fromEntries(Object.entries(slots).map(([slot, name]) => [slot, plans[name]]))]))
  // What a deployment binds to the slots of a plan.
  const binds = (deployment, plan) => slotBindings(plans[plan], workflows[deployment], providers[deployment])
  const cases = []
  const start = (parent = 'orders', input = large, first = started) =>
    hostTree(plans[parent], input, { workflows: workflows[first], providers: providers[first], sources, deployment: first })
  // A move that the check allows.
  function moveParent(tree, to, deployment) {
    if (!tree.move(plans[to], deployment, workflows[deployment], providers[deployment]).allowed) throw Error('REFUSED')
  }
  function moveChild(tree, call, to, deployment) {
    if (!tree.moveChild(call, plans[to], deployment).allowed) throw Error('REFUSED')
  }
  // A check with the record at that moment and what both deployments bind.
  function moveBound(name, tree, from, to, deployment) {
    const { admission } = tree.parent
    const bindings = { from: binds(admission.current?.deployment ?? admission.deployment, from), to: binds(deployment, to) }
    const record = copy(tree.parent)
    const { allowed, proof, digest, divergence } = tree.move(plans[to], deployment, workflows[deployment], providers[deployment])
    cases.push({ name, from, to, deployment, bindings, ...record, expected: allowed ? { allowed, proof, digest } : { allowed, divergence } })
  }
  const notify = run => run.settle(run.claim(), { ticket: 'T1' })
  // The child tells the desk and asks a person. The decision arrives later.
  function ask(tree, call) {
    const child = tree.start(call)
    notify(child)
    return child.claim()
  }
  function decide(tree, call, wait, kind) {
    const child = tree.runs.get(call.child)
    const { subject } = child.read().outstanding.find(({ effect }) => effect === wait.effect)
    child.settle(wait, { kind, actor: 'alice', permission: 'approveOrder', id: 'decision-' + wait.itemPath.join('-'), request: wait.effect, elapsedMs: 5, subject })
    child.finish()
    tree.report(call)
  }
  const done = run => ({ admission: run.admission, ...run.finish() })
  const result = tree => ({ parent: done(tree.parent), children: [...tree.runs.values()].map(done) })
  const scripts = {
    // The child is still the child of the call. It ends under its own plan
    // and deployment, and the parent goes on under the new ones. The new
    // deployment binds the slot of the open call as before.
    'parent moved while its child runs'() {
      const tree = start()
      const call = tree.parent.claim()
      const wait = ask(tree, call)
      moveParent(tree, 'orders told', told)
      decide(tree, call, wait, 'approved')
      tree.parent.settle(tree.parent.claim(), { receipt: 'R1' })
      notify(tree.parent)
      return tree
    },
    // The parent records nothing of the move and takes the result by the
    // contract.
    'child moved while its parent waits'() {
      const tree = start()
      const call = tree.parent.claim()
      const wait = ask(tree, call)
      moveChild(tree, call, 'review reworded', corrected)
      decide(tree, call, wait, 'rejected')
      return tree
    },
    // A correction that needs both runs is two moves.
    'parent and child moved'() {
      const tree = start()
      const call = tree.parent.claim()
      const wait = ask(tree, call)
      moveParent(tree, 'orders told', told)
      moveChild(tree, call, 'review reworded', corrected)
      decide(tree, call, wait, 'rejected')
      return tree
    },
    // No call of the slot is open, so the new deployment may bind another
    // workflow to it. The children that start afterwards are that one. A
    // call that is claimed after the move still has the revision of the
    // header in its delivery, and so has the header of its child.
    'children started after their parent has moved'() {
      const tree = start('two reviews')
      moveParent(tree, 'two reviews told', corrected)
      const [one, two] = [tree.parent.claim(), tree.parent.claim()]
      decide(tree, two, ask(tree, two), 'rejected')
      decide(tree, one, ask(tree, one), 'approved')
      notify(tree.parent)
      return tree
    }
  }
  const runs = Object.fromEntries(Object.entries(scripts).map(([name, script]) => [name, result(script())]))

  // An open call keeps the binding of its slot. The charge of a small
  // order is a write with a status operation.
  const notStarted = { key: small.order, status: 'notStarted' }
  function charging() {
    const tree = start('orders', small)
    tree.parent.append({ kind: 'uncertain', delivery: tree.parent.claim() })
    return tree
  }
  moveBound('uncertain write and a deployment that keeps its provider', charging(), 'orders', 'orders', corrected)
  moveBound('uncertain write and a deployment with another provider for it', charging(), 'orders', 'orders', rebound)
  const waiting = start()
  ask(waiting, waiting.parent.claim())
  moveBound('open call to a workflow and a deployment with another workflow for its slot', waiting, 'orders', 'orders', corrected)

  // The record of a move that broke this rule. The plans allow the move,
  // so its proof is right. An audit that has the deployments finds it. The
  // provider of the new deployment has never seen the charge and says so.
  // The charge is sent again, and the first one may have happened.
  const lost = charging()
  const { history, admission, payloads } = lost.parent
  const { digest: proof } = checkMigration(history, admission, plans.orders, plans.orders, { payloads, sources, deployment: rebound })
  const twice = fixture(undefined, plans.orders, rebound, { sources, children: new Set(['review']),
    resume: { ...migrate(history, admission, { to: plans.orders.revision, deployment: rebound, proof }), payloads } })
  twice.append({ kind: 'fencedNotStarted', delivery: history.events.find(event => event.kind === 'claimed').delivery, evidence: twice.store(notStarted) })
  twice.settle(twice.claim(undefined, 2), { receipt: 'R2' })

  // The call that was claimed after the move to another plan, with the
  // headers that do and do not make a run its child.
  const altered = (run, change) => {
    const { admission, history, payloads } = structuredClone(run)
    change(history, admission)
    return { admission, history, payloads }
  }
  const later = runs['children started after their parent has moved']
  const { delivery } = later.parent.history.events.findLast(event => event.kind === 'claimed' && event.delivery.child)
  const { execution, revision, step, itemPath, effect } = delivery
  const header = { execution, revision, step, itemPath, effect }
  const headers = Object.entries({ 'the revision in the header of the parent': header,
    'the plan that the parent has moved to': { ...header, revision: later.parent.admission.current.revision } })
    .map(([name, parent]) => ({ name, parent, started: startedBy(delivery, parent) }))

  // A child that the record of its parent does not allow. Each run is
  // right by itself. Only the two together are not. The same call under
  // another deployment, with another input or with another decision has
  // the same ID and the same `parent` header.
  function reviewed(first = started, kind = 'approved', input = large, bound = workflows[first]) {
    const tree = hostTree(plans.orders, input, { workflows: bound, providers: providers[first], sources, deployment: first })
    const call = tree.parent.claim()
    decide(tree, call, ask(tree, call), kind)
    if (kind === 'approved') tree.parent.settle(tree.parent.claim(), { receipt: 'R1' })
    return result(tree)
  }
  const approved = reviewed()
  const child = name => [...name.children][0]
  const families = Object.entries({
    'child under a deployment that its parent never had': ['WRONG_DEPLOYMENT', child(reviewed(rebound))],
    'child that was started with another input than the call sent': ['WRONG_CHILD', child(reviewed(started, 'approved', { ...large, amount: 400 }))],
    'parent that records success beside a child that ended rejected': ['WRONG_CHILD', child(reviewed(started, 'rejected'))],
    // Only an auditor who has the deployments finds this one.
    'child that is not the workflow which its deployment binds to the slot': ['WRONG_WORKFLOW',
      child(reviewed(started, 'approved', large, { review: plans['review reworded'] }))]
  }).map(([name, [error, other]]) => ({ name, check: 'child', error, parent: approved.parent, child: other }))

  // Records that replay or the audit refuses.
  const moved = runs['parent moved while its child runs']
  const refused = [
    { name: 'move to the same plan under the deployment in force', check: 'replay', error: 'WRONG_MIGRATION', ...altered(done(twice), (history, admission) => {
      history.events.find(event => event.kind === 'migrated').deployment = history.deployment
      admission.current.deployment = history.deployment
    }) },
    { name: 'move with the proof of another record', check: 'audit', error: 'INVALID_PROOF 2', ...altered(moved.parent, history => {
      history.events.find(event => event.kind === 'migrated').proof = proof
    }) },
    { name: 'child whose header names the plan that its parent has moved to', check: 'replay', error: 'WRONG_CHILD',
      ...altered(later.children[1], (history, admission) => {
        history.parent.revision = admission.parent.revision = later.parent.admission.current.revision
      }) },
    { name: 'uncertain write that the provider of another deployment reports as not started', check: 'audit', error: 'BINDING_CHANGED 3', ...done(twice) },
    ...families
  ]
  // The deployment of a move is admitted like one for a new run. Each of
  // these is the plan of the run and the workflow for each slot.
  const admissions = Object.entries({
    'workflow that provides what the slot requires': ['orders', { review: 'review reworded' }],
    'workflow of another contract': ['orders', { review: 'orders told' }],
    'the workflow itself': ['orders', { review: 'orders' }]
  }).map(([name, [plan, slots]]) => ({ name, plan, workflows: slots,
    reasons: admitDeployment(plans[plan], Object.fromEntries(Object.entries(slots).map(([slot, child]) => [slot, plans[child]]))) }))
  // What each deployment binds, for every slot of the plans here. The
  // revisions are labels. One stands for the deployment of each plan that
  // is used with it.
  const deployments = Object.fromEntries(Object.keys(bound).map(deployment => [deployment, Object.fromEntries(
    Object.keys(plans).flatMap(plan => Object.entries(binds(deployment, plan))).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))]))
  // Every run passes the audit, every child the audit against its parent,
  // and each refused record fails as it says.
  const byRevision = new Map(Object.values(plans).map(bundle => [bundle.revision, bundle]))
  const stored = ({ payloads, ...run }) => ({ ...run, payloads: new Map(Object.entries(payloads).map(([key, text]) => [key, Buffer.from(text)])) })
  const bindings = deployment => deployments[deployment]
  const audit = run => {
    const { history, admission, payloads } = stored(run)
    auditMigrations(history, admission, { payloads, plans: byRevision, sources: () => sources, bindings })
  }
  const replay = run => {
    const { history, admission, payloads } = stored(run)
    return advancedReplay(byRevision.get(admission.current?.revision ?? history.revision), sources)(history, admission, payloads)
  }
  const family = (parent, child) => auditChild(stored(parent), stored(child), { plans: byRevision, sources, bindings })
  for (const tree of Object.values(runs)) {
    for (const run of [tree.parent, ...tree.children]) audit(run)
    for (const child of tree.children) family(tree.parent, child)
  }
  for (const { name, check, error, ...record } of refused) {
    let found
    try {
      if (check === 'child') {
        // Each of the two runs replays and passes the audit by itself.
        for (const run of [record.parent, record.child]) {
          replay(run)
          audit(run)
        }
        family(record.parent, record.child)
      } else if (check === 'audit') audit(record)
      else replay(record)
    } catch ({ message }) {
      found = message
    }
    if (found !== error) throw Error(name + ': ' + found)
  }
  return { plans, cases, trees: { deployments, admissions, runs, delivery, headers, refused } }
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
  // A move goes to the same schema version or to a later one.
  const scripts = {
    'join without a failure to 1.2.0': f => { f.claim(); f.settle(f.claim(), {}) },
    'join without a failure to 1.1.0': f => { f.claim(); f.settle(f.claim(), {}) }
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

// The dependencies of the orders example under a lock where one schema has
// other content, and the new bytes.
function relock(edit) {
  const locked = deps()
  const [entry] = locked.lock.resources
  const file = JSON.parse(locked.sources.get(entry.retrieval))
  edit(file.$defs)
  const text = JSON.stringify(file)
  const lock = structuredClone(locked.lock)
  lock.resources[0].integrity = 'sha256-' + createHash('sha256').update(text).digest('hex')
  const sources = new Map([...locked.sources, [entry.retrieval, Buffer.from(text)]])
  return { dependencies: { ...locked, lock, sources }, sources, resources: { [entry.retrieval]: text } }
}

// The same workflow under a lock where one schema has other content. The case
// holds the plan and the new bytes.
function relocked(bundle) {
  const { sources } = deps()
  const edits = {
    'schema of the open call changed': defs => { defs.receipt.properties.receipt = { type: 'string', maxLength: 5 } },
    'schema of the caller changed': defs => { defs.confirmation.properties.receipt = { type: 'string', maxLength: 5 } },
  }
  return Object.entries(edits).map(([name, edit]) => {
    const { dependencies, sources: newSources, resources } = relock(edit)
    const to = compilePlan(JSON.stringify(document(first)), dependencies)
    const run = positions(bundle, sources, false).charging
    return { name, from: 'first', plan: to, resources, ...copy(run),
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
