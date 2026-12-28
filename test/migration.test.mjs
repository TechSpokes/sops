import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { coffee, fixture } from '../tools/advanced-example.mjs'
import { admitDeployment, deployment as started, hostTree, slotBindings } from '../tools/children-example.mjs'
import { auditChild, childClaims, childOutcome, startedBy } from '../tools/children.mjs'
import { advancedReplay } from '../tools/advanced.mjs'
import { appendReceipt, childExecution, replayHistory } from '../tools/history.mjs'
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
const move = (run, { proof, digest }, next = deployment) => ({ payloads: run.payloads,
  ...migrate(run.history, run.admission, { to: proof.to, deployment: next, proof: digest }) })

test('the committed vectors match the generator', () => assert.deepEqual(vectors(), committed))

test('an allowed run replays under the new plan and not under the old one', () => {
  for (const { name, from, to, plan = committed.plans[to], resources = {}, deployment: next, history, admission, payloads, expected } of committed.cases) {
    if (!expected.allowed) continue
    const run = { history, admission, payloads: bytes(payloads) }
    const before = structuredClone(history)
    const moved = move(run, expected, next)
    assert.deepEqual(history, before)
    const example = from.startsWith('advanced') ? planExample().sources : sources
    const read = (bundle, more = {}, trusted = moved.admission) =>
      advancedReplay(bundle, new Map([...example, ...bytes(more)]))(moved.history, trusted, moved.payloads)
    const { status, outstanding } = read(plan, resources)
    assert.deepEqual([status, outstanding.map(o => o.effect).sort()], ['pending', expected.proof.open], name)
    // A move of the deployment alone keeps the plan. The admission says
    // which deployment is in force.
    if (expected.proof.from === expected.proof.to) assert.throws(() => read(plan, resources, admission), /ADMISSION_MISMATCH current/, name)
    else assert.throws(() => read(committed.plans[from]), /WRONG_PLAN/, name)
    assert.equal(digest(expected.proof), expected.digest)
  }
})

test('recorded transitions do not change the verdict, and a call that is due may still change', () => {
  const compiled = plans()
  const at = (record, claim) => {
    const f = fixture(order, compiled.first, digest('old'), { sources, record })
    f.settle(f.claim(), { ticket: 'T1' })
    if (claim) f.claim()
    return f
  }
  const plain = ({ allowed, divergence, proof: { version, ...proof } = {} }) => [allowed, divergence, proof]
  for (const to of ['step-added-after', 'taken-edge-changed', 'open-input-changed'])
    assert.deepEqual(plain(check(at(true, true), compiled.first, compiled[to])), plain(check(at(false, true), compiled.first, compiled[to])), to)
  // The input of the open call may not change. Before the claim it may.
  assert.equal(check(at(false, true), compiled.first, compiled['open-input-changed']).divergence.reason, 'CALLS_CHANGED')
  assert.equal(check(at(false, false), compiled.first, compiled['open-input-changed']).allowed, true)
})

test('each stored case gives its verdict, and there is one for each reason', () => {
  assert.deepEqual(committed.cases.map(({ name, expected }) => [name, expected.allowed ? 'allowed' : expected.divergence.reason]), [
    ['charging first', 'SAME_PLAN'], ['charging step-added-after', 'allowed'],
    // A completed call that is replaced, and another input of the open call.
    ['charging completed-step-replaced', 'CALLS_CHANGED'], ['charging taken-edge-changed', 'PATH_CHANGED'],
    ['charging open-input-changed', 'CALLS_CHANGED'], ['stopping step-added-after', 'CANCELLED'], ['closed step-added-after', 'CLOSED'],
    // Fewer calls may be open, so the new plan cannot read the claims.
    ['parallel fewer-at-once', 'INVALID_CLAIM'], ['parallel other-join', 'JOIN_CHANGED'],
    // The name of a member and the permission of an approval are part of the request.
    ['parallel other-name', 'CALLS_CHANGED'], ['approval other-permission', 'CALLS_CHANGED'], ['check other-answer', 'OUTCOME_CHANGED'],
    // A move goes to the same schema version or to a later one.
    ['join without a failure to 1.2.0', 'allowed'], ['join without a failure to 1.1.0', 'UNSUPPORTED_VERSION'],
    ['schema of the open call changed', 'CONTRACT_CHANGED'], ['schema of the caller changed', 'CONTRACT_CHANGED'],
    ['uncertain write and a deployment that keeps its provider', 'allowed'],
    ['uncertain write and a deployment with another provider for it', 'BINDING_CHANGED'],
    ['open call to a workflow and a deployment with another workflow for its slot', 'BINDING_CHANGED']])
  for (const { name, from, to, plan = committed.plans[to], resources = {}, deployment: next, bindings, history, admission, payloads, expected } of committed.cases) {
    const example = from.startsWith('advanced') ? planExample().sources : sources
    const { allowed, proof, digest: proofDigest, divergence } = checkMigration(history, admission, committed.plans[from], plan,
      { payloads: bytes(payloads), sources: example, newSources: new Map([...example, ...bytes(resources)]), deployment: next, bindings })
    assert.deepEqual(allowed ? { allowed, proof, digest: proofDigest } : { allowed, divergence }, expected, name)
  }
  // The two records of the version cases are the same but for the plan.
  const [up, down] = ['1.2.0', '1.1.0'].map(version => committed.cases.find(({ name }) => name === 'join without a failure to ' + version))
  assert.deepEqual(up.history.events.map(event => event.kind), down.history.events.map(event => event.kind))
  assert.deepEqual([committed.plans[up.to].plan.schemaVersion, committed.plans[down.to].plan.schemaVersion], ['1.2.0', '1.1.0'])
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

const verdict = name => committed.cases.find(vector => vector.name === name).expected
const reason = name => [verdict(name).allowed, verdict(name).divergence]

test('a move may change the deployment alone, and the same plan under the deployment in force is no move', () => {
  // The stored verdict. Without a deployment the one in force stays.
  assert.deepEqual(reason('charging first'), [false, { reason: 'SAME_PLAN' }])

  const compiled = plans()
  const f = fixture(order, compiled.first, digest('old'), { sources })
  f.settle(f.claim(), { ticket: 'T1' })
  f.claim()
  const same = next => check(f, compiled.first, compiled.first, next && { deployment: next })
  assert.deepEqual([same(), same(digest('old'))].map(result => result.divergence), [{ reason: 'SAME_PLAN' }, { reason: 'SAME_PLAN' }])
  const allowed = same(digest('new'))
  assert.equal(allowed.allowed, true)
  // The proof has the usual fields, with the plan on both sides.
  assert.deepEqual(Object.keys(allowed.proof), ['from', 'to', 'version', 'transitions', 'open'])
  assert.equal(allowed.proof.from, allowed.proof.to)
  // The event records the new deployment, and replay takes the same plan
  // with an admission that names it.
  const moved = move(f, allowed, digest('new'))
  assert.deepEqual(moved.history.events.at(-1), { sequence: moved.history.events.length, kind: 'migrated', from: compiled.first.revision,
    to: compiled.first.revision, deployment: digest('new'), proof: allowed.digest })
  assert.deepEqual(moved.admission.current, { revision: compiled.first.revision, deployment: digest('new') })
  assert.equal(advancedReplay(compiled.first, sources)(moved.history, moved.admission, moved.payloads).status, 'pending')
  assert.throws(() => advancedReplay(compiled.first, sources)(moved.history, f.admission, moved.payloads), /ADMISSION_MISMATCH current/)
  // The deployment in force is now the new one, not that of the header.
  const next = to => check(moved, compiled.first, compiled.first, { deployment: to })
  assert.deepEqual(next(digest('new')).divergence, { reason: 'SAME_PLAN' })
  assert.equal(next(digest('old')).allowed, true)
  // The audit repeats the check with the deployment of the event.
  const given = { payloads: moved.payloads, plans: new Map([[compiled.first.revision, compiled.first]]), sources: () => sources }
  auditMigrations(moved.history, moved.admission, given)
  const forged = structuredClone(moved.history)
  forged.events.at(-1).proof = digest('other')
  assert.throws(() => auditMigrations(forged, moved.admission, given), { message: 'INVALID_PROOF ' + forged.events.length })
  // An event that changes neither is no move.
  const idle = structuredClone(moved.history)
  idle.events.at(-1).deployment = digest('old')
  const trusted = { ...moved.admission, current: { ...moved.admission.current, deployment: digest('old') } }
  assert.throws(() => replayHistory(idle, trusted), /WRONG_MIGRATION/)
  // A cancelled run does not move to another deployment either.
  f.append({ kind: 'cancelRequested' })
  assert.deepEqual(check(f, compiled.first, compiled.first, { deployment: digest('new') }).divergence, { reason: 'CANCELLED' })
})

// The plan in force of a stored run.
const inForce = ({ history, admission }) =>
  Object.values(committed.plans).find(bundle => bundle.revision === (admission.current?.revision ?? history.revision))
const replayed = run => advancedReplay(inForce(run), sources)(run.history, run.admission, bytes(run.payloads))
const everyPlan = new Map(Object.values(committed.plans).map(bundle => [bundle.revision, bundle]))
const audited = ({ history, admission, payloads }, bindings) =>
  auditMigrations(history, admission, { payloads: bytes(payloads), plans: everyPlan, sources: () => sources, bindings })
// What a deployment of the trees binds to each slot.
const bindingsOf = deployment => committed.trees.deployments[deployment]
// Each claim of a call to a workflow with the deployments that were in
// force for the parent while the call was open.
const stored = ({ payloads, ...run }) => ({ ...run, payloads: bytes(payloads) })
// A child against the record of its parent: with the plans and the
// deployments, or with the two records alone.
const related = (parent, child, known = true) =>
  auditChild(stored(parent), stored(child), known ? { plans: everyPlan, sources, bindings: bindingsOf } : undefined)

test('runs that call each other move one by one', () => {
  const { deployments, runs, delivery, headers } = committed.trees
  assert.deepEqual(Object.keys(runs), ['parent moved while its child runs', 'child moved while its parent waits', 'parent and child moved',
    'children started after their parent has moved'])
  const moves = run => run.history.events.filter(event => event.kind === 'migrated').length
  const revision = name => committed.plans[name].revision
  for (const [name, { parent, children }] of Object.entries(runs)) {
    // Every run replays under its own plan in force and passes the audit.
    for (const run of [parent, ...children]) {
      assert.deepEqual(replayed(run), run.expected, name)
      audited(run, bindingsOf)
      assert.notEqual(run.expected.status, 'pending', name)
    }
    // A child got the input of the call, is the workflow that its
    // deployment binds to the slot, and the parent took what it ended with.
    for (const child of children) {
      related(parent, child)
      related(parent, child, false)
      assert.deepEqual(deployments[child.history.deployment].review, { workflow: child.history.revision }, name)
      assert.equal(child.history.parent.revision, parent.history.revision, name)
    }
  }
  const [first, told, corrected] = Object.keys(deployments)
  assert.equal(first, started)
  // The second deployment binds the slot of the review as the first does.
  assert.deepEqual(deployments[told], deployments[first])
  assert.deepEqual([deployments[first].review, deployments[corrected].review], [{ workflow: revision('review') }, { workflow: revision('review reworded') }])
  assert.deepEqual(Object.values(runs).map(({ parent, children }) => [moves(parent), ...children.map(moves)]), [[1, 0], [0, 1], [1, 1], [1, 0, 0]])
  // The parent moves. The child is not touched and ends under its own plan.
  const up = runs['parent moved while its child runs']
  assert.deepEqual([up.parent.admission.current, up.children[0].history.deployment, up.children[0].admission.current, up.parent.expected.status],
    [{ revision: revision('orders told'), deployment: told }, first, undefined, 'returned'])
  // The child moves. The parent records nothing and takes the result.
  const down = runs['child moved while its parent waits']
  assert.deepEqual(down.parent.expected.value, { code: 'declined', value: { reason: 'rejected after a second look' } })
  assert.deepEqual([down.children[0].history.revision, down.children[0].admission.current],
    [revision('review'), { revision: revision('review reworded'), deployment: corrected }])
  // No call of the slot was open at the move, so the slot got another
  // workflow, and both children are that one.
  const after = runs['children started after their parent has moved']
  assert.deepEqual(after.children.map(child => [child.history.revision, child.history.deployment]),
    [[revision('review reworded'), corrected], [revision('review reworded'), corrected]])
  // A call that is claimed after the move has the revision of the header.
  assert.equal(delivery.revision, after.parent.history.revision)
  assert.notEqual(delivery.revision, after.parent.admission.current.revision)
  assert.deepEqual(headers.map(({ name, started }) => [name, started]),
    [['the revision in the header of the parent', true], ['the plan that the parent has moved to', false]])
  for (const { name, parent: header, started } of headers) assert.equal(startedBy(delivery, header), started, name)
})

test('records that replay or an audit refuses, and a child that does not fit its parent', () => {
  const { refused } = committed.trees
  assert.deepEqual(refused.map(({ name, check: kind, error }) => [name, kind, error]), [
    ['move to the same plan under the deployment in force', 'replay', 'WRONG_MIGRATION'],
    ['move with the proof of another record', 'audit', 'INVALID_PROOF 2'],
    ['child whose header names the plan that its parent has moved to', 'replay', 'WRONG_CHILD'],
    ['uncertain write that the provider of another deployment reports as not started', 'audit', 'BINDING_CHANGED 3'],
    ['child under a deployment that its parent never had', 'child', 'WRONG_DEPLOYMENT'],
    ['child that was started with another input than the call sent', 'child', 'WRONG_CHILD'],
    ['parent that records success beside a child that ended rejected', 'child', 'WRONG_CHILD'],
    ['child that is not the workflow which its deployment binds to the slot', 'child', 'WRONG_WORKFLOW']])
  const by = Object.fromEntries(refused.map(({ name, ...rest }) => [name, rest]))
  for (const [name, { check: kind, error, ...record }] of Object.entries(by)) {
    if (kind !== 'child') assert.throws(() => kind === 'audit' ? audited(record, bindingsOf) : replayed(record), { message: error }, name)
    else {
      // Each of the two runs is right by itself. Only the pair is refused.
      for (const run of [record.parent, record.child]) {
        assert.doesNotThrow(() => replayed(run), name)
        assert.doesNotThrow(() => audited(run, bindingsOf), name)
      }
      assert.ok(startedBy(record.parent.history.events[0].delivery, record.child.history.parent), name)
      assert.throws(() => related(record.parent, record.child), { message: error }, name)
    }
  }
  // The proof says nothing of the bindings, so replay and an audit without
  // the deployments accept the move that sent the charge twice.
  const twice = by['uncertain write that the provider of another deployment reports as not started']
  assert.doesNotThrow(() => replayed(twice))
  assert.doesNotThrow(() => audited(twice))
  assert.deepEqual(twice.history.events.map(event => event.kind + (event.delivery ? ' ' + event.delivery.attempt : '')),
    ['claimed 1', 'uncertain 1', 'migrated', 'fencedNotStarted 1', 'claimed 2', 'succeeded 2', 'returned'])

  // The deployment is compared with the two records alone.
  const foreign = by['child under a deployment that its parent never had']
  assert.throws(() => related(foreign.parent, foreign.child, false), { message: 'WRONG_DEPLOYMENT' })
  // The input and the result need the plans: the parent sent 300 and the
  // child got 400, or the parent charged and the child ended `rejected`.
  const given = by['child that was started with another input than the call sent']
  const ended = by['parent that records success beside a child that ended rejected']
  assert.deepEqual([JSON.parse(given.child.payloads[given.child.history.input]).amount, given.child.expected.status], [400, 'returned'])
  assert.deepEqual([ended.parent.expected.status, ended.child.expected.value.code], ['returned', 'rejected'])
  for (const { parent, child } of [given, ended]) assert.doesNotThrow(() => related(parent, child, false))
  // The workflow needs the deployments as well.
  const other = by['child that is not the workflow which its deployment binds to the slot']
  assert.doesNotThrow(() => auditChild(stored(other.parent), stored(other.child), { plans: everyPlan, sources }))
  assert.throws(() => auditChild(stored(other.parent), stored(other.child), { plans: new Map(), sources }), { message: 'UNKNOWN_PLAN' })

  // A run that no claim of the record names, and one whose only claim was
  // fenced after a lookup that found nothing.
  const elsewhere = committed.trees.runs['children started after their parent has moved'].parent
  assert.throws(() => related(elsewhere, foreign.child, false), { message: 'WRONG_CHILD' })
  const tree = hostTree(committed.plans.orders, { order: 'A1', amount: 300 }, { workflows: { review: committed.plans.review }, sources })
  const lost = tree.parent.claim()
  tree.parent.append({ kind: 'uncertain', delivery: lost })
  assert.equal(tree.lookup(lost), false)
  assert.throws(() => auditChild(tree.parent, stored(given.child)), { message: 'WRONG_CHILD' })
  // The claim that started a child is the last one that names it. Its
  // window is closed by the event that settles the call.
  const [claim] = childClaims(foreign.parent.history)
  assert.deepEqual(claim.inForce, [{ revision: foreign.parent.history.revision, deployment: started }])
})

test('an open call keeps the binding of its slot in a move', () => {
  const bundle = name => committed.plans[name]
  const stored = name => committed.cases.find(vector => vector.name === name)
  // The stored cases: another provider for an uncertain write, and another
  // workflow for a call whose child runs. Each names the open effect.
  for (const [name, slot] of [['uncertain write and a deployment with another provider for it', 'payments'],
    ['open call to a workflow and a deployment with another workflow for its slot', 'review']]) {
    const { bindings: { from, to }, history, admission, payloads, deployment: next, expected } = stored(name)
    const run = { history, admission, payloads: bytes(payloads) }
    assert.deepEqual(expected.divergence.reason, 'BINDING_CHANGED', name)
    assert.equal(expected.divergence.effects.length, 1, name)
    assert.notDeepEqual(from[slot], to[slot], name)
    // Without the bindings the check does not apply the rule, and a slot
    // without a binding counts as changed.
    assert.equal(check(run, bundle('orders'), bundle('orders'), { deployment: next }).allowed, true, name)
    const { [slot]: gone, ...rest } = from
    assert.deepEqual(check(run, bundle('orders'), bundle('orders'), { deployment: next, bindings: { from: rest, to: rest } }).divergence,
      expected.divergence, name)
  }
  // The binding of another slot may change.
  const kept = stored('uncertain write and a deployment that keeps its provider')
  assert.deepEqual([kept.bindings.from.payments, kept.bindings.to.payments], [{ provider: 'payments' }, { provider: 'payments' }])
  assert.notDeepEqual(kept.bindings.from.review, kept.bindings.to.review)

  // The synthetic host gives the bindings with every move.
  const large = { order: 'A1', amount: 300 }
  const tree = hostTree(bundle('orders'), large, { workflows: { review: bundle('review') }, sources })
  const call = tree.parent.claim()
  const child = tree.start(call)
  // Another workflow or a provider for the slot of the open call.
  const changed = { reason: 'BINDING_CHANGED', effects: [call.effect] }
  assert.deepEqual(tree.move(bundle('orders'), digest('other'), { review: bundle('review reworded') }).divergence, changed)
  assert.deepEqual(tree.move(bundle('orders'), digest('other'), {}).divergence, changed)
  assert.equal(tree.parent.admission.current, undefined)
  // Another plan under a deployment that keeps the binding. The child stays.
  assert.equal(tree.move(bundle('orders told'), digest('told'), { review: bundle('review') }).allowed, true)
  assert.equal(tree.start(call), child)
  // The child can still move as a run of its own.
  assert.equal(tree.moveChild(call, bundle('review reworded'), digest('other')).allowed, true)
  assert.ok(startedBy(call, tree.runs.get(call.child).admission.parent))
  // Once no call of the slot is open, the slot can get another workflow.
  const moved = tree.runs.get(call.child)
  moved.settle(moved.claim(), { ticket: 'T1' })
  const wait = moved.claim()
  const { subject } = moved.read().outstanding.find(({ effect }) => effect === wait.effect)
  moved.settle(wait, { kind: 'approved', actor: 'alice', permission: 'approveOrder', id: 'decision-', request: wait.effect, elapsedMs: 5, subject })
  tree.report(call)
  const charge = tree.parent.claim()
  assert.equal(tree.move(bundle('orders told'), digest('later'), { review: bundle('review reworded') }).allowed, true)
  // The open charge keeps its provider.
  assert.deepEqual(tree.move(bundle('orders told'), digest('last'), { review: bundle('review reworded') }, { payments: 'payments two' }).divergence,
    { reason: 'BINDING_CHANGED', effects: [charge.effect] })
  // A lookup of the child settles only a claim that names one.
  tree.parent.append({ kind: 'uncertain', delivery: charge })
  assert.throws(() => tree.lookup(charge), { message: 'NO_CHILD' })
})

test('the deployment of a move is admitted as for a new run, before the check', () => {
  const bundle = name => committed.plans[name]
  const { admissions } = committed.trees
  assert.deepEqual(admissions.map(({ name, reasons }) => [name, reasons]), [
    ['workflow that provides what the slot requires', []],
    ['workflow of another contract', ['WRONG_PORT review']],
    ['the workflow itself', ['CYCLE review', 'WRONG_PORT review']]])
  assert.deepEqual(admitDeployment(bundle('two reviews'), { desk: bundle('review') }), ['UNKNOWN_SLOT desk'])
  for (const { name, plan, workflows, reasons } of admissions)
    assert.deepEqual(admitDeployment(bundle(plan), Object.fromEntries(Object.entries(workflows).map(([slot, child]) => [slot, bundle(child)]))), reasons, name)
  // A workflow provides exactly what the slot requires, as a composition
  // says it for a package.
  const slot = bundle('orders').plan.nodes.find(node => node.slot === 'review').operation
  assert.deepEqual(bundle('review').plan.provides, slot)
  assert.notDeepEqual(bundle('orders told').plan.provides, slot)

  // The move stops there with every reason. Nothing is checked or recorded.
  const large = { order: 'A1', amount: 300 }
  const tree = hostTree(bundle('orders'), large, { workflows: { review: bundle('review') }, sources })
  const call = tree.parent.claim()
  const before = structuredClone(tree.parent.history)
  assert.deepEqual(tree.move(bundle('orders'), digest('unfit'), { review: bundle('orders') }),
    { allowed: false, divergence: { reason: 'DEPLOYMENT_REFUSED', reasons: ['CYCLE review', 'WRONG_PORT review'] } })
  assert.deepEqual(tree.move(bundle('orders told'), digest('unfit'), { review: bundle('orders') }).divergence,
    { reason: 'DEPLOYMENT_REFUSED', reasons: ['WRONG_PORT review'] })
  assert.deepEqual([tree.parent.history, tree.parent.admission.current], [before, undefined])
  // The check alone allows that move, because it reads no package. So a
  // move without the first step starts a child of another contract.
  const { history, admission, payloads } = tree.parent
  assert.equal(checkMigration(history, admission, bundle('orders'), bundle('orders'), { payloads, sources, deployment: digest('unfit') }).allowed, true)
  // The refusal comes before the check, also where the check would refuse.
  assert.deepEqual(tree.move(bundle('orders'), started, { review: bundle('orders') }).divergence.reason, 'DEPLOYMENT_REFUSED')
  // A deployment holds one plan for the workflow of the run.
  assert.equal(tree.move(bundle('orders told'), digest('told'), { review: bundle('review') }).allowed, true)
  assert.deepEqual(tree.move(bundle('orders'), digest('told')).divergence, { reason: 'DEPLOYMENT_REFUSED', reasons: ['PLAN_MISMATCH'] })
  assert.equal(tree.start(call).admission.revision, bundle('review').revision)
})

test('a result of a child that does not fit the contract of the slot is an answer that cannot be used', () => {
  const large = { order: 'A1', amount: 300 }
  // The stored result of the child is replaced by one that the contract
  // of the slot does not allow.
  const recorded = result => {
    const tree = hostTree(committed.plans.orders, large, { workflows: { review: committed.plans.review }, sources })
    const call = tree.parent.claim()
    const child = tree.start(call)
    tree.runs.set(call.child, { admission: child.admission, read: () => result })
    tree.report(call)
    const { kind, classification, code, payload } = tree.parent.history.events.at(-1)
    return [kind, classification, code, JSON.parse(tree.parent.payloads.get(payload)), tree.parent.read().value?.code]
  }
  const declared = (code, value) => ({ status: 'terminated', value: { code, value } })
  // An output of another form, a declared error of another form, and a
  // code that the contract does not declare. The step takes `fault`.
  assert.deepEqual(recorded({ status: 'returned', value: { reviewer: 7 } }), ['failed', 'invalidOutput', 'INVALID_OUTPUT', {}, 'unavailable'])
  assert.deepEqual(recorded(declared('rejected', { reason: 7 })), ['failed', 'invalidOutput', 'INVALID_ERROR', {}, 'unavailable'])
  assert.deepEqual(recorded(declared('other', {})), ['failed', 'invalidOutput', 'INVALID_ERROR', {}, 'unavailable'])
  // What fits is recorded as it is.
  assert.deepEqual(recorded({ status: 'returned', value: { reviewer: 'alice' } }).slice(0, 4), ['succeeded', undefined, undefined, { reviewer: 'alice' }])
  assert.deepEqual(recorded(declared('rejected', { reason: 'no' })).slice(0, 4), ['failed', 'declared', 'rejected', { reason: 'no' }])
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
