// The migration vectors. See docs/migration.md.
// node tools/migration-example.mjs writes them.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fixture } from './advanced-example.mjs'
import { advancedReplay } from './advanced.mjs'
import { admitDeployment, deployment as started, hostTree, slotBindings } from './children-example.mjs'
import { auditChild, startedBy } from './children.mjs'
import { childExecution } from './history.mjs'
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
  // `moving` names the deployment of the move and says how it differs.
  function add(position, to, record = false, [label, deployment] = []) {
    const run = positions(compiled.first, sources, record)[position]
    cases.push({ name: [position, to, ...(record ? ['recorded'] : [])].join(' ') + (label ? ', ' + label : ''), from: 'first', to,
      ...(deployment && { deployment }), ...copy(run),
      expected: checkMigration(run.history, run.admission, compiled.first, compiled[to], { payloads: run.payloads, sources, deployment }) })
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
  // The same plan under another deployment is a move. Under the deployment
  // in force nothing would change.
  add('charging', 'first', false, ['another deployment', deployments.new])
  add('charging', 'first', false, ['the deployment in force', deployments.old])
  add('stopping', 'first', false, ['another deployment', deployments.new])
  add('closed', 'first', false, ['another deployment', deployments.new])
  const tree = treeVectors()
  Object.assign(compiled, tree.plans)
  cases.push(...tree.cases)
  return { plans: compiled, cases, moved: moved(positions(compiled.first, sources, true).charging, compiled, sources), trees: tree.trees }
}

// ---- Runs that call each other. See "Runs that call each other" in
// docs/migration.md.
const corrected = digest('corrected orders deployment')
const provided = digest('orders deployment with a provider for the review')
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
    // The review gets another amount, which changes the call that is open.
    'orders other input': edited(source, doc => { doc.steps.review.input = { object: { order: from('/input/order'), amount: literal(7) } } }),
    // Another reason for a rejection. The contract stays.
    'review reworded': edited(review, doc => { doc.steps.rejected.payload = literal({ reason: 'rejected after a second look' }) }),
    // The review would no longer provide what its caller relies on.
    'review other contract': edited(review, doc => { doc.provides.permissions = [] }),
    // Two orders are reviewed at the same time.
    'two reviews': compilePlan(JSON.stringify(document(reviews('end'))), locked),
    // The desk is told after both reviews.
    'two reviews told': compilePlan(JSON.stringify(document({ ...reviews('tell'),
      tell: { call: 'desk', input: from('/input'), success: 'end', fault: 'unavailable' } })), locked)
  }
  // The workflow that each deployment binds to the slot `review`. The
  // third one binds it to a provider. The last one has another provider
  // for the payments. Every other slot has the provider of its name.
  const bound = { [started]: { review: 'review' }, [corrected]: { review: 'review reworded' }, [provided]: {}, [rebound]: { review: 'review' } }
  const providers = { [rebound]: { payments: 'payments two' } }
  const workflows = Object.fromEntries(Object.entries(bound).map(([deployment, slots]) =>
    [deployment, Object.fromEntries(Object.entries(slots).map(([slot, name]) => [slot, plans[name]]))]))
  // What a deployment binds to the slots of a plan.
  const binds = (deployment, plan) => slotBindings(plans[plan], workflows[deployment], providers[deployment])
  const cases = []
  const start = (parent = 'orders', input = large, first = started) =>
    hostTree(plans[parent], input, { workflows: workflows[first], providers: providers[first], sources, deployment: first })
  // A check with the record at that moment. `move` applies it when it is allowed.
  function checked(name, run, from, to, deployment, move, bindings) {
    const record = copy(run)
    const { allowed, proof, digest, divergence } = move()
    cases.push({ name, from, to, ...(deployment && { deployment }), ...(bindings && { bindings }), ...record,
      expected: allowed ? { allowed, proof, digest } : { allowed, divergence } })
  }
  const moveParent = (name, tree, from, to, deployment) =>
    checked(name, tree.parent, from, to, deployment, () => tree.move(plans[to], deployment, workflows[deployment], providers[deployment]))
  // The same with what both deployments bind in the case, for the rule
  // that an open call to a provider keeps its binding.
  function moveBound(name, tree, from, to, deployment) {
    const { admission } = tree.parent
    const bindings = { from: binds(admission.current?.deployment ?? admission.deployment, from), to: binds(deployment, to) }
    checked(name, tree.parent, from, to, deployment, () => tree.move(plans[to], deployment, workflows[deployment], providers[deployment]), bindings)
  }
  const moveChild = (name, tree, call, from, to, deployment) =>
    checked(name, tree.runs.get(call.child), from, to, deployment, () => tree.moveChild(call, plans[to], deployment))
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
    // and deployment, and the parent goes on under the new ones.
    'parent moved while its child runs'() {
      const tree = start()
      const call = tree.parent.claim()
      const wait = ask(tree, call)
      moveParent('parent with an open call to a workflow', tree, 'orders', 'orders told', corrected)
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
      moveChild('called run that waits for a person', tree, call, 'review', 'review reworded', corrected)
      decide(tree, call, wait, 'rejected')
      return tree
    },
    // A correction that needs both runs is two moves.
    'parent and child moved'() {
      const tree = start()
      const call = tree.parent.claim()
      const wait = ask(tree, call)
      moveParent('parent before its child moves', tree, 'orders', 'orders told', corrected)
      moveChild('called run after its parent has moved', tree, call, 'review', 'review reworded', corrected)
      decide(tree, call, wait, 'rejected')
      return tree
    },
    'child and parent moved'() {
      const tree = start()
      const call = tree.parent.claim()
      const wait = ask(tree, call)
      moveChild('called run before its parent moves', tree, call, 'review', 'review reworded', corrected)
      moveParent('parent after its child has moved', tree, 'orders', 'orders told', corrected)
      decide(tree, call, wait, 'approved')
      tree.parent.settle(tree.parent.claim(), { receipt: 'R1' })
      notify(tree.parent)
      return tree
    },
    // The first review was started under the first deployment and stays as
    // it is. The second starts after the move, with what the new deployment
    // binds.
    'deployment moved alone'() {
      const tree = start('two reviews')
      const one = tree.parent.claim()
      const wait = ask(tree, one)
      moveParent('same plan and another deployment, with an open call to a workflow', tree, 'two reviews', 'two reviews', corrected)
      const two = tree.parent.claim()
      decide(tree, two, ask(tree, two), 'rejected')
      decide(tree, one, wait, 'rejected')
      return tree
    },
    // The parent moves to another plan. A call that is claimed afterwards
    // still has the revision of the header in its delivery, and so has the
    // header of the child it starts.
    'child started after its parent has moved to another plan'() {
      const tree = start('two reviews')
      const one = tree.parent.claim()
      const wait = ask(tree, one)
      moveParent('parent with one of two calls to a workflow open', tree, 'two reviews', 'two reviews told', corrected)
      const two = tree.parent.claim()
      decide(tree, two, ask(tree, two), 'approved')
      decide(tree, one, wait, 'approved')
      notify(tree.parent)
      return tree
    },
    // The new deployment binds the slot to a provider. The child that has
    // started ends as a child, and the later call is an ordinary call.
    'slot bound to a provider after the move'() {
      const tree = start('two reviews')
      const one = tree.parent.claim()
      const wait = ask(tree, one)
      moveParent('same plan and a deployment that binds the slot to a provider', tree, 'two reviews', 'two reviews', provided)
      tree.parent.settle(tree.parent.claim(), { reviewer: 'bob' })
      decide(tree, one, wait, 'approved')
      return tree
    },
    // The start decides, not the claim: a child that is admitted after the
    // move is what the new deployment binds.
    'call claimed before the move and started after it'() {
      const tree = start()
      const call = tree.parent.claim()
      moveParent('same plan and another deployment, before the child is started', tree, 'orders', 'orders', corrected)
      decide(tree, call, ask(tree, call), 'rejected')
      return tree
    },
    // The start of the first attempt never arrived. The lookup finds no
    // child, and the second attempt starts one after the move.
    'call claimed again after the move'() {
      const tree = start()
      const lost = tree.parent.claim()
      tree.parent.append({ kind: 'uncertain', delivery: lost })
      moveParent('same plan and another deployment, with an uncertain start', tree, 'orders', 'orders', corrected)
      if (tree.lookup(lost)) throw Error('CHILD_FOUND')
      const call = tree.parent.claim(undefined, 2)
      decide(tree, call, ask(tree, call), 'rejected')
      return tree
    },
    // A claim for a workflow keeps its form. Under a deployment that binds
    // the slot to a provider no child starts for it, so the attempt is
    // refused like an uncertain start that found no child, and the next
    // claim is an ordinary call.
    'call claimed for a workflow and not started, slot bound to a provider after the move'() {
      const tree = start()
      const lost = tree.parent.claim()
      tree.parent.append({ kind: 'uncertain', delivery: lost })
      moveParent('same plan and a deployment that binds the slot to a provider, with an uncertain start', tree, 'orders', 'orders', provided)
      if (tree.lookup(lost)) throw Error('CHILD_FOUND')
      tree.parent.settle(tree.parent.claim(undefined, 2), { reviewer: 'bob' })
      tree.parent.settle(tree.parent.claim(), { receipt: 'R1' })
      return tree
    },
    // The same when nothing is known of the start. The host looks for the
    // child first. It finds no run, refuses the attempt in that commit,
    // and records `uncertain` and the fence.
    'call claimed for a workflow, slot bound to a provider before the start'() {
      const tree = start()
      const call = tree.parent.claim()
      moveParent('same plan and a deployment that binds the slot to a provider, before the child is started', tree, 'orders', 'orders', provided)
      if (tree.start(call)) throw Error('CHILD_FOUND')
      tree.parent.settle(tree.parent.claim(undefined, 2), { reviewer: 'bob' })
      tree.parent.settle(tree.parent.claim(), { receipt: 'R1' })
      return tree
    }
  }
  const trees = Object.fromEntries(Object.entries(scripts).map(([name, script]) => [name, script()]))
  const runs = Object.fromEntries(Object.entries(trees).map(([name, tree]) => [name, result(tree)]))

  // Refusals. An open call to a workflow is compared like any other call.
  const waiting = () => {
    const tree = start()
    const call = tree.parent.claim()
    ask(tree, call)
    return { tree, call }
  }
  const one = waiting()
  moveParent('open call to a workflow with another input', one.tree, 'orders', 'orders other input', corrected)
  moveChild('called run that would provide another contract', one.tree, one.call, 'review', 'review other contract', corrected)
  moveParent('same plan and the deployment in force, with an open call to a workflow', one.tree, 'orders', 'orders', started)
  // What the review returns has other content in the lock of the new plan.
  const other = relock(defs => { defs.review.properties.reviewer = { type: 'string', maxLength: 5 } })
  const to = compilePlan(source, other.dependencies)
  cases.push({ name: 'schema of the open call to a workflow changed', from: 'orders', plan: to, resources: other.resources, deployment: corrected,
    ...copy(one.tree.parent), expected: checkMigration(one.tree.parent.history, one.tree.parent.admission, plans.orders, to,
      { payloads: one.tree.parent.payloads, sources, newSources: other.sources, deployment: corrected }) })

  // An open call to a provider keeps its binding. The charge of a small
  // order is a write with a status operation.
  const notStarted = { key: small.order, status: 'notStarted' }
  function charging(state) {
    const tree = start('orders', small)
    const sent = tree.parent.claim()
    if (state !== 'in flight') tree.parent.append({ kind: 'uncertain', delivery: sent })
    if (state === 'fenced') tree.parent.append({ kind: 'fencedNotStarted', delivery: sent, evidence: tree.parent.store(notStarted) })
    return tree
  }
  moveBound('uncertain write and a deployment with another provider for it', charging('uncertain'), 'orders', 'orders', rebound)
  moveBound('write in flight and a deployment with another provider for it', charging('in flight'), 'orders', 'orders', rebound)
  moveBound('uncertain write, another plan and a deployment with another provider for it', charging('uncertain'), 'orders', 'orders told', rebound)
  moveBound('uncertain write and a deployment that keeps its provider', charging('uncertain'), 'orders', 'orders', corrected)
  moveBound('write fenced as not started and a deployment with another provider for it', charging('fenced'), 'orders', 'orders', rebound)
  // The slot of the review has a provider, and the new deployment has a
  // workflow for it.
  function reviewing(parent) {
    const tree = start(parent, large, provided)
    for (const call of tree.parent.read().ready.map(request => tree.parent.claim(request))) tree.parent.append({ kind: 'uncertain', delivery: call })
    return tree
  }
  moveBound('two uncertain calls to a provider and a deployment with a workflow for their slot', reviewing('two reviews'), 'two reviews', 'two reviews', started)

  // Records of a move that broke this rule. The plans allow the move, so
  // its proof is right. An audit that has the deployments finds it.
  function forced(tree, plan, deployment) {
    const { history, admission, payloads } = tree.parent
    const { digest: proof } = checkMigration(history, admission, plans[plan], plans[plan], { payloads, sources, deployment })
    return fixture(undefined, plans[plan], deployment, { sources, children: new Set(Object.keys(workflows[deployment])),
      resume: { ...migrate(history, admission, { to: plans[plan].revision, deployment, proof }), payloads } })
  }
  // The provider of the new deployment has never seen the charge and says
  // so. The charge is sent again, and the first one may have happened.
  const twice = forced(charging('uncertain'), 'orders', rebound)
  twice.append({ kind: 'fencedNotStarted', delivery: twice.history.events.find(event => event.kind === 'claimed').delivery, evidence: twice.store(notStarted) })
  twice.settle(twice.claim(undefined, 2), { receipt: 'R2' })
  // The call went to a provider. A lookup of a child finds none, and a
  // child is started while the provider may have done the review.
  const mirrored = forced(reviewing('orders'), 'orders', started)
  const [sent] = mirrored.history.events.filter(event => event.kind === 'claimed').map(event => event.delivery)
  mirrored.append({ kind: 'fencedNotStarted', delivery: sent, evidence: mirrored.store({ execution: childExecution(sent.effect), attempt: 1, found: false }) })
  mirrored.claim(undefined, 2)
  const rebindings = [
    { name: 'uncertain write that the provider of another deployment reports as not started', check: 'audit', error: 'BINDING_CHANGED 3', ...done(twice) },
    { name: 'uncertain call to a provider that a lookup of a child settles after its slot got a workflow', check: 'audit', error: 'BINDING_CHANGED 3',
      ...copy(mirrored) }]

  // The call that was claimed after the move to another plan, with the
  // headers that do and do not make a run its child.
  const altered = (run, change) => {
    const { admission, history, payloads } = structuredClone(run)
    change(history, admission)
    return { admission, history, payloads }
  }
  const later = runs['child started after its parent has moved to another plan']
  const { delivery } = later.parent.history.events.findLast(event => event.kind === 'claimed' && event.delivery.child)
  const { execution, revision, step, itemPath, effect } = delivery
  const header = { execution, revision, step, itemPath, effect }
  const headers = Object.entries({ 'the revision in the header of the parent': header,
    'the plan that the parent has moved to': { ...header, revision: later.parent.admission.current.revision } })
    .map(([name, parent]) => ({ name, parent, started: startedBy(delivery, parent) }))

  // A child that its parent's record does not allow. Each run is right by
  // itself. Only the two together are not.
  // The order is approved, so the review returns the same under each plan.
  function reviewed(first, moves = []) {
    const tree = start('orders', large, first)
    const call = tree.parent.claim()
    decide(tree, call, ask(tree, call), 'approved')
    const charge = tree.parent.claim()
    for (const deployment of moves) if (!tree.move(plans.orders, deployment, workflows[deployment], providers[deployment]).allowed) throw Error('REFUSED')
    tree.parent.settle(charge, { receipt: 'R1' })
    return result(tree)
  }
  // The parent moves after its child has returned.
  const afterwards = reviewed(started, [corrected])
  // The child of the same call under the deployment that it moved to, and
  // under one that it never had.
  const [early] = reviewed(corrected).children
  const [foreign] = reviewed(rebound).children
  // The parent moves twice. Its second child starts in between.
  const between = start('two reviews')
  const [ahead, behind] = [between.parent.claim(), between.parent.claim()]
  decide(between, ahead, ask(between, ahead), 'approved')
  if (!between.move(plans['two reviews'], corrected, workflows[corrected]).allowed) throw Error('REFUSED')
  const waits = ask(between, behind)
  if (!between.move(plans['two reviews told'], rebound, workflows[rebound], providers[rebound]).allowed) throw Error('REFUSED')
  decide(between, behind, waits, 'approved')
  notify(between.parent)
  const twoMoves = result(between)
  // The deployment in force binds one workflow, and another one starts.
  const unbound = hostTree(plans.orders, large, { workflows: { review: plans['review reworded'] }, sources })
  const stray = unbound.parent.claim()
  decide(unbound, stray, ask(unbound, stray), 'approved')
  // The host refuses a claim that names a child without the lookup, after
  // the slot got a provider. The child had started, and the provider does
  // the review a second time.
  const orphan = start()
  const kept = orphan.parent.claim()
  const pending = ask(orphan, kept)
  if (!orphan.move(plans.orders, provided, workflows[provided]).allowed) throw Error('REFUSED')
  orphan.parent.append({ kind: 'uncertain', delivery: kept })
  orphan.parent.append({ kind: 'fencedNotStarted', delivery: kept,
    evidence: orphan.parent.store({ execution: kept.child, attempt: kept.attempt, found: false }) })
  orphan.parent.settle(orphan.parent.claim(undefined, 2), { reviewer: 'bob' })
  orphan.parent.settle(orphan.parent.claim(), { receipt: 'R1' })
  const left = orphan.runs.get(kept.child)
  const { subject } = left.read().outstanding.find(({ effect }) => effect === pending.effect)
  left.settle(pending, { kind: 'approved', actor: 'alice', permission: 'approveOrder', id: 'decision-', request: pending.effect, elapsedMs: 5, subject })
  const orphaned = result(orphan)
  const families = [
    { name: 'child under a deployment that its parent moved to after the call was settled', error: 'WRONG_DEPLOYMENT',
      parent: afterwards.parent, child: early },
    { name: 'child under a deployment that its parent never had', error: 'WRONG_DEPLOYMENT', parent: afterwards.parent, child: foreign },
    // The proof does not cover the deployment of a move, and the trusted
    // admission has only the last one. The child shows the change.
    { name: 'child of a parent whose first of two moves names another deployment', error: 'WRONG_DEPLOYMENT',
      parent: altered(twoMoves.parent, history => { history.events.find(event => event.kind === 'migrated').deployment = provided }),
      child: twoMoves.children[1] },
    { name: 'run that the record of the parent does not ask for', error: 'WRONG_CHILD', parent: runs['slot bound to a provider after the move'].parent,
      child: afterwards.children[0] },
    { name: 'child of a claim that was fenced as not started', error: 'FENCED_CHILD', parent: orphaned.parent, child: orphaned.children[0] },
    // The first attempt was fenced before the move, and the second one
    // starts the child under the new deployment. A child under the first
    // deployment was there at the lookup, or it started late.
    { name: 'child under the deployment of an attempt that was fenced before the move', error: 'WRONG_DEPLOYMENT',
      parent: runs['call claimed again after the move'].parent, child: afterwards.children[0] },
    // Only an auditor who has the deployments finds this one.
    { name: 'child that is not the workflow which its deployment binds to the slot', error: 'WRONG_WORKFLOW', parent: afterwards.parent,
      child: done(unbound.runs.get(stray.child)) }
  ].map(({ name, error, parent, child }) => ({ name, check: 'child', error, parent, child }))

  // Records that replay or the audit refuses.
  const alone = runs['deployment moved alone'].parent
  const proofOf = name => cases.find(vector => vector.name === name).expected.digest
  const refused = [
    { name: 'move to the same plan under the deployment in force', check: 'replay', error: 'WRONG_MIGRATION', ...altered(alone, (history, admission) => {
      history.events.find(event => event.kind === 'migrated').deployment = history.deployment
      admission.current.deployment = history.deployment
    }) },
    { name: 'move of the deployment alone with the proof of another record', check: 'audit', error: 'INVALID_PROOF 2', ...altered(alone, history => {
      history.events.find(event => event.kind === 'migrated').proof = proofOf('same plan and another deployment, before the child is started')
    }) },
    { name: 'child whose header names the plan that its parent has moved to', check: 'replay', error: 'WRONG_CHILD',
      ...altered(later.children[1], (history, admission) => {
        history.parent.revision = admission.parent.revision = later.parent.admission.current.revision
      }) },
    ...rebindings,
    ...families
  ]
  // The deployment of a move is admitted like one for a new run. Each of
  // these is the plan of the run and the workflow for each slot.
  const admissions = Object.entries({
    'workflow that provides what the slot requires': ['orders', { review: 'review reworded' }],
    'workflow of another contract': ['orders', { review: 'orders told' }],
    'the workflow itself': ['orders', { review: 'orders' }],
    'workflow for a slot that the plan has not': ['two reviews', { desk: 'review' }]
  }).map(([name, [plan, slots]]) => ({ name, plan, workflows: slots,
    reasons: admitDeployment(plans[plan], Object.fromEntries(Object.entries(slots).map(([slot, child]) => [slot, plans[child]]))) }))
  // What each deployment binds, for every slot of the plans here. The
  // revisions are labels. One stands for the deployment of each plan that
  // is used with it.
  const deployments = Object.fromEntries(Object.keys(bound).map(deployment => [deployment, Object.fromEntries(
    Object.keys(plans).flatMap(plan => Object.entries(binds(deployment, plan))).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))]))
  // Every run passes the audit, and each refused record fails as it says.
  const byRevision = new Map(Object.values(plans).map(bundle => [bundle.revision, bundle]))
  const stored = payloads => new Map(Object.entries(payloads).map(([key, text]) => [key, Buffer.from(text)]))
  const audit = ({ history, admission, payloads }) => auditMigrations(history, admission,
    { payloads: stored(payloads), plans: byRevision, sources: () => sources, bindings: deployment => deployments[deployment] })
  const replay = ({ history, admission, payloads }) =>
    advancedReplay(byRevision.get(admission.current?.revision ?? history.revision), sources)(history, admission, stored(payloads))
  // A child against the record of its parent, with the deployments.
  const family = (parent, child) => auditChild(parent.history, child.history,
    { plans: byRevision, bindings: deployment => deployments[deployment] })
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
    'unrelated schema changed': defs => { defs.notice.description = 'No longer used by an open call' },
    // The check reads the text of a schema, so no keyword is refused here.
    'format added to the schema of the caller': defs => { defs.confirmation.properties.receipt = { type: 'string', format: 'date' } }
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
