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

test('the verdict does not depend on recorded transitions', () => {
  for (const { name, expected } of committed.cases.filter(c => c.name.endsWith(' recorded'))) {
    const plain = committed.cases.find(c => c.name + ' recorded' === name).expected
    const { version, ...proof } = expected.proof ?? {}
    const { version: other, ...same } = plain.proof ?? {}
    assert.deepEqual([expected.allowed, expected.divergence, proof], [plain.allowed, plain.divergence, same], name)
  }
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

test('the calls of a step cover every field of a request except the name of the slot', () => {
  const { plan, revision } = committed.plans['parallel start']
  const run = { ...committed.cases.find(vector => vector.name === 'parallel other-name') }
  run.payloads = bytes(run.payloads)
  // A member has its position among the sorted names, and its effect ID
  // follows from the header of the record.
  const { history } = run
  assert.equal(history.revision, revision)
  assert.deepEqual(Object.keys(plan.nodes.find(node => node.id === 'go').parallel).sort().map((branch, i) =>
    digest([history.execution, history.revision, 'go', [i]])), history.events.map(event => event.delivery.effect))
  const moved = edit => {
    const steps = structuredClone(plan)
    edit(steps.nodes.find(node => node.id === 'go'))
    return { plan: steps, revision: digest(steps) }
  }
  const verdict = to => check(run, committed.plans['parallel start'], to).divergence?.reason ?? 'allowed'
  // Another name of the slot is no difference. Every other field is one.
  assert.equal(verdict(moved(node => { for (const member of Object.values(node.parallel)) member.slot = 'other' })), 'allowed')
  assert.equal(verdict(moved(node => { node.parallel = { a: node.parallel.a, c: node.parallel.b } })), 'CALLS_CHANGED')
  assert.equal(verdict(moved(node => { node.parallel.b.operation = { ...node.parallel.b.operation, permissions: ['other'] } })), 'CALLS_CHANGED')
  assert.equal(verdict(moved(node => { node.parallel.b.reconcile = node.parallel.b.operation })), 'CALLS_CHANGED')
  assert.equal(verdict(moved(node => { node.parallel.b.input = { value: { order: 'A1', amount: 31 } } })), 'CALLS_CHANGED')
  // The input is the value that was sent, whatever binding builds it.
  assert.equal(verdict(moved(node => { node.parallel.b.input = { value: order } })), 'allowed')
  // Without a claim none of them is a difference.
  const due = { ...committed.cases.find(vector => vector.name === 'parallel-due other-name') }
  due.payloads = bytes(due.payloads)
  assert.equal(check(due, committed.plans['parallel start'], moved(node => { node.parallel.b.input = { value: { order: 'A1', amount: 31 } } })).allowed, true)
})

test('two plans that differ only in the name of a parallel member', () => {
  const [from, to] = ['parallel start', 'parallel other-name'].map(name => committed.plans[name].plan)
  const renamed = structuredClone(to)
  const node = renamed.nodes.find(node => node.id === 'go')
  assert.deepEqual(Object.keys(node.parallel), ['a', 'c'])
  node.parallel = { a: node.parallel.a, b: node.parallel.c }
  assert.deepEqual(renamed, from)
  assert.deepEqual(committed.plans['parallel-due start'], committed.plans['parallel start'])
  const expected = name => committed.cases.find(vector => vector.name === name).expected
  // With a claim the name is part of what was sent. Without one the step is
  // only a position.
  assert.deepEqual(expected('parallel other-name').divergence, { step: 'go', itemPath: [], reason: 'CALLS_CHANGED' })
  assert.equal(expected('parallel-due other-name').allowed, true)
  assert.deepEqual(expected('parallel-due other-name').proof.transitions, [])
})

test('a claim that only the new plan refuses is found at its step', () => {
  const vector = name => committed.cases.find(vector => vector.name === name)
  // The journal of the new plan refuses the last claim of each record.
  for (const name of ['claim-after-error require-all', 'claim below a failure to 1.1.0']) {
    const { from, to, history, admission, payloads } = vector(name)
    assert.equal(history.events.at(-1).kind, 'claimed', name)
    assert.doesNotThrow(() => replayHistory(history, admission, committed.plans[from].plan), name)
    const moved = migrate(history, admission, { to: committed.plans[to].revision, deployment, proof: digest('none') })
    assert.throws(() => replayHistory(moved.history, moved.admission, committed.plans[to].plan), { message: 'JOIN_STOPPED' }, name)
  }
  // With another join the difference is the join, at the step of the join
  // and not at the first step of the run.
  const other = vector('claim-after-error require-all')
  assert.equal(other.history.events[0].delivery.step, 'notify')
  assert.deepEqual(other.expected, { allowed: false, divergence: { step: 'go', itemPath: [], reason: 'JOIN_CHANGED' } })
  // With the same join and the same calls it is the code of the journal.
  const same = vector('claim below a failure to 1.1.0')
  const join = name => committed.plans[name].plan.nodes.find(node => node.id === 'review').map.join
  assert.deepEqual([same.from, same.to].map(join), ['requireAll', 'requireAll'])
  assert.deepEqual(same.expected, { allowed: false, divergence: { step: 'review', itemPath: [], reason: 'JOIN_STOPPED' } })
  // An earlier difference comes first, and so does another step in place
  // of the join.
  const run = { ...other, payloads: bytes(other.payloads) }
  const changed = edit => {
    const plan = structuredClone(committed.plans[other.to].plan)
    edit(Object.fromEntries(plan.nodes.map(node => [node.id, node])))
    return { plan, revision: digest(plan) }
  }
  const verdict = to => check(run, committed.plans[other.from], to).divergence
  assert.deepEqual(verdict(changed(nodes => { nodes.notify.input = { value: { order: 'A1', amount: 31 } } })),
    { step: 'notify', itemPath: [], reason: 'CALLS_CHANGED' })
  assert.deepEqual(verdict(changed(nodes => { nodes.go.parallel.b.input = { value: { order: 'A1', amount: 31 } } })),
    { step: 'go', itemPath: [], reason: 'JOIN_CHANGED' })
  assert.deepEqual(verdict(changed(nodes => { nodes.notify.success = 'end' })), { step: 'go', itemPath: [], reason: 'PATH_CHANGED' })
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
  // The stored verdicts. Without a deployment the one in force stays.
  assert.deepEqual(reason('charging first'), [false, { reason: 'SAME_PLAN' }])
  assert.deepEqual(reason('charging first, the deployment in force'), [false, { reason: 'SAME_PLAN' }])
  assert.deepEqual(reason('stopping first, another deployment'), [false, { reason: 'CANCELLED' }])
  assert.deepEqual(reason('closed first, another deployment'), [false, { reason: 'CLOSED' }])
  const alone = verdict('charging first, another deployment')
  assert.equal(alone.allowed, true)
  // The proof has the usual fields, with the plan on both sides.
  assert.deepEqual(Object.keys(alone.proof), ['from', 'to', 'version', 'transitions', 'open'])
  assert.equal(alone.proof.from, alone.proof.to)

  const compiled = plans()
  const f = fixture(order, compiled.first, digest('old'), { sources })
  f.settle(f.claim(), { ticket: 'T1' })
  f.claim()
  const same = next => check(f, compiled.first, compiled.first, next && { deployment: next })
  assert.deepEqual([same(), same(digest('old'))].map(result => result.divergence), [{ reason: 'SAME_PLAN' }, { reason: 'SAME_PLAN' }])
  const allowed = same(digest('new'))
  assert.equal(allowed.allowed, true)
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
const claims = ({ history }) => childClaims(history).map(({ delivery, inForce }) =>
  ({ delivery, deployment: inForce[0].deployment, open: inForce.map(({ deployment }) => deployment) }))
// A child against the record of its parent, with and without the deployments.
const related = (parent, child, known = true) =>
  auditChild(parent.history, child.history, known ? { plans: everyPlan, bindings: bindingsOf } : undefined)

test('runs that call each other move one by one', () => {
  const { deployments, runs } = committed.trees
  assert.deepEqual(Object.keys(runs), ['parent moved while its child runs', 'child moved while its parent waits', 'parent and child moved',
    'child and parent moved', 'deployment moved alone', 'child started after its parent has moved to another plan', 'slot bound to a provider after the move',
    'call claimed before the move and started after it', 'call claimed again after the move',
    'call claimed for a workflow and not started, slot bound to a provider after the move',
    'call claimed for a workflow, slot bound to a provider before the start'])
  const moves = run => run.history.events.filter(event => event.kind === 'migrated').length
  for (const [name, { parent, children }] of Object.entries(runs)) {
    // Every run replays under its own plan in force and passes the audit.
    for (const run of [parent, ...children]) {
      assert.deepEqual(replayed(run), run.expected, name)
      audited(run)
      audited(run, bindingsOf)
      assert.notEqual(run.expected.status, 'pending', name)
    }
    // A child is the workflow that a deployment binds to the slot which
    // was in force for the parent while the call was open. It keeps that
    // plan and that deployment in its header, and its `parent` header names
    // the call as the delivery does.
    for (const child of children) {
      related(parent, child)
      related(parent, child, false)
      const [first] = claims(parent).filter(({ delivery }) => delivery.child === child.history.execution)
      const { delivery } = first
      assert.equal(delivery.child, childExecution(delivery.effect))
      assert.ok(first.open.includes(child.history.deployment), name)
      assert.deepEqual(deployments[child.history.deployment].review, { workflow: child.history.revision }, name)
      assert.ok(startedBy(delivery, child.history.parent), name)
      assert.deepEqual(child.history.parent, child.admission.parent)
      // The revision is that of the parent's header, also after a move.
      assert.deepEqual([delivery.revision, child.history.parent.revision], [parent.history.revision, parent.history.revision], name)
      // The parent took what the child ended with, by the outcome table.
      const { value, failure } = childOutcome(child.expected)
      const settled = parent.history.events.find(event => ['succeeded', 'failed'].includes(event.kind) && event.delivery.child === delivery.child)
      assert.deepEqual([settled.kind, settled.code, JSON.parse(parent.payloads[settled.payload])],
        [failure ? 'failed' : 'succeeded', failure?.code, value], name)
    }
  }
  const tree = name => runs[name]
  const revision = name => committed.plans[name].revision
  const current = run => run.admission.current
  const [first, corrected, provided, rebound] = Object.keys(deployments)
  assert.equal(first, started)
  // Each deployment binds every slot: a workflow by its plan revision, or
  // a provider by a name.
  const provider = name => ({ provider: name })
  const others = { desk: provider('desk'), payments: provider('payments') }
  assert.deepEqual(Object.values(deployments), [{ ...others, review: { workflow: revision('review') } },
    { ...others, review: { workflow: revision('review reworded') } }, { ...others, review: provider('review') },
    { ...others, payments: provider('payments two'), review: { workflow: revision('review') } }])

  // The parent moves. The child is not touched and ends under its own plan.
  const up = tree('parent moved while its child runs')
  assert.deepEqual([moves(up.parent), moves(up.children[0]), current(up.parent), current(up.children[0])],
    [1, 0, { revision: revision('orders told'), deployment: corrected }, undefined])
  assert.deepEqual([up.parent.expected.status, up.parent.expected.value, up.children[0].expected.value],
    ['returned', { receipt: 'R1' }, { reviewer: 'alice' }])
  // The child moves. The parent records nothing and takes the result.
  const down = tree('child moved while its parent waits')
  assert.deepEqual([moves(down.parent), moves(down.children[0]), current(down.parent), current(down.children[0])],
    [0, 1, undefined, { revision: revision('review reworded'), deployment: corrected }])
  assert.deepEqual(down.parent.expected.value, { code: 'declined', value: { reason: 'rejected after a second look' } })
  assert.equal(down.children[0].history.revision, revision('review'))
  // Both move, each with its own check, in either order. The verdict of
  // each is the same whether the other run has moved or not.
  const both = tree('parent and child moved')
  assert.deepEqual([moves(both.parent), moves(both.children[0])], [1, 1])
  assert.deepEqual(both.parent.expected.value, { code: 'declined', value: { reason: 'rejected after a second look' } })
  const other = tree('child and parent moved')
  assert.deepEqual([moves(other.parent), moves(other.children[0]), other.parent.expected.status], [1, 1, 'returned'])
  assert.deepEqual([current(other.parent), current(other.children[0])],
    [{ revision: revision('orders told'), deployment: corrected }, { revision: revision('review reworded'), deployment: corrected }])
  assert.deepEqual(verdict('parent after its child has moved'), verdict('parent before its child moves'))
  assert.deepEqual(verdict('called run before its parent moves'), verdict('called run after its parent has moved'))
  // The deployment alone: the started child is kept, and the later call
  // starts what the new deployment binds.
  const alone = tree('deployment moved alone')
  const event = alone.parent.history.events.find(event => event.kind === 'migrated')
  assert.deepEqual([event.from, event.to, event.deployment], [revision('two reviews'), revision('two reviews'), corrected])
  assert.deepEqual(claims(alone.parent).map(claim => claim.deployment), [first, corrected])
  assert.deepEqual(alone.children.map(child => child.history.deployment), [first, corrected])
  assert.deepEqual(alone.children.map(child => [child.history.revision, child.expected.value.value.reason]),
    [[revision('review'), 'rejected by the reviewer'], [revision('review reworded'), 'rejected after a second look']])
  assert.equal(alone.parent.expected.status, 'returned')
  // A deployment that binds the slot to a provider: the later claim names
  // no child.
  const direct = tree('slot bound to a provider after the move')
  assert.equal(current(direct.parent).deployment, provided)
  assert.deepEqual(direct.parent.history.events.filter(event => event.kind === 'claimed').map(event => 'child' in event.delivery), [true, false])
  assert.deepEqual([direct.children.length, direct.parent.expected.status], [1, 'returned'])
  // The start decides, not the claim: a child that is admitted after the
  // move is what the new deployment binds.
  const late = tree('call claimed before the move and started after it')
  assert.deepEqual(claims(late.parent).map(claim => claim.deployment), [first])
  assert.deepEqual([late.children[0].history.revision, late.children[0].history.deployment], [revision('review reworded'), corrected])
  const retried = tree('call claimed again after the move')
  assert.deepEqual(claims(retried.parent).map(({ delivery, deployment: bound }) => [delivery.attempt, bound]), [[1, first], [2, corrected]])
  assert.deepEqual([retried.children[0].history.revision, retried.children[0].history.deployment], [revision('review reworded'), corrected])
  // A claim for a workflow keeps its form. Under a deployment with a
  // provider for the slot it is refused, and the next claim names no child.
  const refused = tree('call claimed for a workflow and not started, slot bound to a provider after the move')
  assert.deepEqual(refused.parent.history.events.filter(event => event.delivery?.step === 'review').map(event => [event.kind, event.delivery.attempt, 'child' in event.delivery]),
    [['claimed', 1, true], ['uncertain', 1, true], ['fencedNotStarted', 1, true], ['claimed', 2, false], ['succeeded', 2, false]])
  assert.deepEqual([refused.children.length, refused.parent.expected.status, current(refused.parent).deployment], [0, 'returned', provided])
  // The same when nothing is known of the start: the lookup finds no run,
  // and the record takes `uncertain` and the fence after the move.
  const unsent = tree('call claimed for a workflow, slot bound to a provider before the start')
  assert.deepEqual(unsent.parent.history.events.slice(0, 5).map(event => [event.kind, event.delivery?.attempt, event.delivery && 'child' in event.delivery]),
    [['claimed', 1, true], ['migrated', undefined, undefined], ['uncertain', 1, true], ['fencedNotStarted', 1, true], ['claimed', 2, false]])
  const fence = unsent.parent.history.events[3]
  assert.deepEqual(JSON.parse(unsent.parent.payloads[fence.evidence]), { execution: fence.delivery.child, attempt: 1, found: false })
  assert.deepEqual([unsent.children.length, unsent.parent.expected.status, current(unsent.parent).deployment], [0, 'returned', provided])
  assert.equal(verdict('same plan and a deployment that binds the slot to a provider, before the child is started').allowed, true)
})

test('a claim that names a child under a provider is looked up before it is refused', () => {
  const bundle = name => committed.plans[name]
  const large = { order: 'A1', amount: 300 }
  const provided = digest('provided')
  const kinds = tree => tree.parent.history.events.map(event => event.kind + (event.delivery ? ' ' + event.delivery.attempt : ''))
  const begin = () => hostTree(bundle('orders'), large, { workflows: { review: bundle('review') }, sources })
  // No run under the ID: the attempt is refused in the commit of the
  // lookup, and the next claim names no child.
  const none = begin()
  const call = none.parent.claim()
  assert.equal(none.move(bundle('orders'), provided, {}).allowed, true)
  assert.equal(none.start(call), undefined)
  assert.deepEqual(kinds(none), ['claimed 1', 'migrated', 'uncertain 1', 'fencedNotStarted 1'])
  // A fence directly after the claim is no valid transition.
  const direct = structuredClone(none.parent.history)
  direct.events.splice(2, 1)
  direct.events.forEach((event, index) => { event.sequence = index + 1 })
  assert.throws(() => replayHistory(direct, { ...none.parent.admission, headVersion: direct.events.length }), /INVALID_TRANSITION/)
  // A late delivery of the refused claim starts nothing.
  assert.throws(() => none.start(call), { message: 'LATE_START' })
  assert.equal(none.runs.size, 0)
  const again = none.parent.claim(undefined, 2)
  assert.deepEqual(['child' in again, again.attempt], [false, 2])
  // A start that was uncertain already takes only the fence.
  const known = begin()
  const lost = known.parent.claim()
  known.parent.append({ kind: 'uncertain', delivery: lost })
  known.move(bundle('orders'), provided, {})
  assert.equal(known.start(lost), undefined)
  assert.deepEqual(kinds(known), ['claimed 1', 'uncertain 1', 'migrated', 'fencedNotStarted 1'])
  // A child that exists is kept: no fence, and the parent takes its result.
  const kept = begin()
  const first = kept.parent.claim()
  const child = kept.start(first)
  kept.move(bundle('orders'), provided, {})
  assert.equal(kept.start(first), child)
  assert.equal(kept.lookup(first), true)
  assert.deepEqual(kinds(kept), ['claimed 1', 'migrated'])
  child.settle(child.claim(), { ticket: 'T1' })
  const wait = child.claim()
  const { subject } = child.read().outstanding.find(({ effect }) => effect === wait.effect)
  child.settle(wait, { kind: 'approved', actor: 'alice', permission: 'approveOrder', id: 'decision-', request: wait.effect, elapsedMs: 5, subject })
  kept.report(first)
  assert.deepEqual(kinds(kept), ['claimed 1', 'migrated', 'succeeded 1'])
  auditChild(kept.parent.history, child.history)
  // Another run under the ID: the call ends with WRONG_CHILD.
  const taken = begin()
  const occupied = taken.parent.claim()
  taken.occupy(occupied, large)
  taken.move(bundle('orders'), provided, {})
  assert.equal(taken.lookup(occupied), false)
  assert.deepEqual(taken.parent.history.events.slice(2).map(event => [event.kind, event.code]), [['failed', 'WRONG_CHILD']])

  // A host that refuses without the lookup leaves a child without a
  // caller, and the provider does the work again. Each record is right by
  // itself. The audit of the child refuses the two together.
  const { parent, child: orphan, error } = committed.trees.refused.find(({ name }) => name === 'child of a claim that was fenced as not started')
  assert.deepEqual(parent.history.events.map(event => event.kind + (event.delivery ? ' ' + event.delivery.attempt : '')),
    ['claimed 1', 'migrated', 'uncertain 1', 'fencedNotStarted 1', 'claimed 2', 'succeeded 2', 'claimed 1', 'succeeded 1', 'returned'])
  assert.deepEqual([orphan.expected.status, orphan.history.deployment, error], ['returned', started, 'FENCED_CHILD'])
  assert.ok(startedBy(parent.history.events[0].delivery, orphan.history.parent))
  assert.throws(() => related(parent, orphan, false), { message: 'FENCED_CHILD' })
  // The claim that started a child is the last one that names it. A child
  // under the deployment of an attempt that was fenced did not start by
  // that attempt.
  const stale = committed.trees.refused.find(({ name }) => name === 'child under the deployment of an attempt that was fenced before the move')
  const named = childClaims(stale.parent.history)
  assert.deepEqual(named.map(({ delivery, inForce }) => [delivery.attempt, inForce.length]), [[1, 2], [2, 1]])
  assert.deepEqual([stale.child.history.deployment, named[0].inForce[0].deployment, named[1].inForce[0].deployment === started], [started, started, false])
  assert.throws(() => related(stale.parent, stale.child, false), { message: 'WRONG_DEPLOYMENT' })
})

test('an open call to a workflow is compared like any other call', () => {
  const allowed = ['parent with an open call to a workflow', 'called run that waits for a person', 'parent before its child moves',
    'called run after its parent has moved', 'called run before its parent moves', 'parent after its child has moved', 'same plan and another deployment, with an open call to a workflow',
    'parent with one of two calls to a workflow open', 'same plan and a deployment that binds the slot to a provider',
    'same plan and another deployment, before the child is started', 'same plan and another deployment, with an uncertain start',
    'same plan and a deployment that binds the slot to a provider, with an uncertain start']
  // The open call is in the proof with its effect ID, whatever answers it.
  for (const name of allowed) assert.deepEqual([verdict(name).allowed, verdict(name).proof?.open.length], [true, 1], name)
  assert.deepEqual(reason('open call to a workflow with another input'), [false, { step: 'review', itemPath: [], reason: 'CALLS_CHANGED' }])
  assert.deepEqual(reason('schema of the open call to a workflow changed'), [false, { step: 'review', itemPath: [], reason: 'CONTRACT_CHANGED' }])
  assert.deepEqual(reason('called run that would provide another contract'), [false, { reason: 'CONTRACT_CHANGED' }])
  assert.deepEqual(reason('same plan and the deployment in force, with an open call to a workflow'), [false, { reason: 'SAME_PLAN' }])
})

test('after a move the child is still the child, by the revision in the header of its parent', () => {
  const { delivery, headers, refused, runs } = committed.trees
  const { parent } = runs['child started after its parent has moved to another plan']
  // The call was claimed after the move and has the revision of the header.
  const at = kind => parent.history.events.findIndex(kind)
  assert.ok(at(event => event.kind === 'migrated') < at(event => event.delivery?.delivery === delivery.delivery))
  assert.equal(delivery.revision, parent.history.revision)
  assert.notEqual(delivery.revision, parent.admission.current.revision)
  assert.deepEqual(headers.map(({ name, started }) => [name, started]),
    [['the revision in the header of the parent', true], ['the plan that the parent has moved to', false]])
  for (const { name, parent: header, started } of headers) assert.equal(startedBy(delivery, header), started, name)
  assert.equal(headers[1].parent.revision, parent.admission.current.revision)

  assert.deepEqual(refused.map(({ name, check, error }) => [name, check, error]), [
    ['move to the same plan under the deployment in force', 'replay', 'WRONG_MIGRATION'],
    ['move of the deployment alone with the proof of another record', 'audit', 'INVALID_PROOF 2'],
    ['child whose header names the plan that its parent has moved to', 'replay', 'WRONG_CHILD'],
    ['uncertain write that the provider of another deployment reports as not started', 'audit', 'BINDING_CHANGED 3'],
    ['uncertain call to a provider that a lookup of a child settles after its slot got a workflow', 'audit', 'BINDING_CHANGED 3'],
    ['child under a deployment that its parent moved to after the call was settled', 'child', 'WRONG_DEPLOYMENT'],
    ['child under a deployment that its parent never had', 'child', 'WRONG_DEPLOYMENT'],
    ['child of a parent whose first of two moves names another deployment', 'child', 'WRONG_DEPLOYMENT'],
    ['run that the record of the parent does not ask for', 'child', 'WRONG_CHILD'],
    ['child of a claim that was fenced as not started', 'child', 'FENCED_CHILD'],
    ['child under the deployment of an attempt that was fenced before the move', 'child', 'WRONG_DEPLOYMENT'],
    ['child that is not the workflow which its deployment binds to the slot', 'child', 'WRONG_WORKFLOW']])
  for (const { name, check: kind, error, ...record } of refused) {
    if (kind === 'child') assert.throws(() => related(record.parent, record.child), { message: error }, name)
    else assert.throws(() => kind === 'audit' ? audited(record, bindingsOf) : replayed(record), { message: error }, name)
  }
})

test('a child is checked against the record of its parent', () => {
  const families = Object.fromEntries(committed.trees.refused.filter(({ check: kind }) => kind === 'child').map(({ name, ...rest }) => [name, rest]))
  const [first, corrected, provided, rebound] = Object.keys(committed.trees.deployments)
  // Each of the two runs is right by itself: it replays, and its moves
  // pass the audit. Only the two together are refused.
  for (const [name, { parent, child }] of Object.entries(families)) for (const run of [parent, child]) {
    assert.doesNotThrow(() => replayed(run), name)
    assert.doesNotThrow(() => audited(run, bindingsOf), name)
  }
  const deployed = ({ history }) => [history.deployment, ...history.events.filter(event => event.kind === 'migrated').map(event => event.deployment)]
  const kinds = ({ history }) => history.events.map(event => event.kind)

  // The parent moved to the deployment of the child, but only after the
  // call was settled. The header of the child names the call as it is.
  const late = families['child under a deployment that its parent moved to after the call was settled']
  assert.deepEqual([deployed(late.parent), late.child.history.deployment], [[first, corrected], corrected])
  assert.ok(kinds(late.parent).indexOf('succeeded') < kinds(late.parent).indexOf('migrated'))
  const [claim] = childClaims(late.parent.history)
  assert.ok(startedBy(claim.delivery, late.child.history.parent))
  assert.deepEqual(claim.inForce, [{ revision: late.parent.history.revision, deployment: first }])
  // The same record with the move before the settlement allows the child.
  const moved = structuredClone(late.parent.history)
  const at = kind => moved.events.findIndex(event => event.kind === kind)
  moved.events.splice(at('succeeded'), 0, ...moved.events.splice(at('migrated'), 1))
  assert.deepEqual(childClaims(moved)[0].inForce.map(({ deployment }) => deployment), [first, corrected])
  assert.doesNotThrow(() => auditChild(moved, late.child.history, { plans: everyPlan, bindings: bindingsOf }))

  // A deployment that the parent never had.
  const foreign = families['child under a deployment that its parent never had']
  assert.deepEqual([deployed(foreign.parent), foreign.child.history.deployment], [[first, corrected], rebound])
  // The proof does not cover the deployment of a move, and the trusted
  // admission holds only the last one. The child shows that the first of
  // two moves was replaced.
  const replaced = families['child of a parent whose first of two moves names another deployment']
  assert.deepEqual([deployed(replaced.parent), replaced.child.history.deployment], [[first, provided, rebound], corrected])
  const honest = structuredClone(replaced.parent)
  honest.history.events.find(event => event.kind === 'migrated').deployment = corrected
  assert.doesNotThrow(() => related(honest, replaced.child))
  // A run that no claim of the record names, and a run whose header does
  // not name the call.
  assert.throws(() => related(families['run that the record of the parent does not ask for'].parent, late.child), { message: 'WRONG_CHILD' })
  const renamed = structuredClone(late.child)
  renamed.history.parent.step = 'other'
  assert.throws(() => related(honest, renamed), { message: 'WRONG_CHILD' })
  // The deployment was in force, but it binds another workflow to the
  // slot. This needs the deployments.
  const other = families['child that is not the workflow which its deployment binds to the slot']
  assert.deepEqual([other.child.history.deployment, other.child.history.revision], [first, committed.plans['review reworded'].revision])
  assert.doesNotThrow(() => related(other.parent, other.child, false))
  assert.throws(() => related(other.parent, other.child), { message: 'WRONG_WORKFLOW' })
  assert.throws(() => auditChild(other.parent.history, other.child.history, { plans: new Map(), bindings: bindingsOf }), { message: 'UNKNOWN_PLAN' })
  // The other refusals need the records alone.
  for (const [name, { parent, child, error }] of Object.entries(families))
    if (error !== 'WRONG_WORKFLOW') assert.throws(() => related(parent, child, false), { message: error }, name)

  // The window of a call that is not settled is open to the end.
  const { parent } = committed.trees.runs['deployment moved alone']
  const open = { ...parent.history, events: parent.history.events.filter(event => !['succeeded', 'failed'].includes(event.kind)) }
  assert.deepEqual(childClaims(open).map(({ inForce }) => inForce.map(({ deployment }) => deployment)), [[first, corrected], [corrected]])
  assert.deepEqual(childClaims(parent.history).map(({ inForce }) => inForce.map(({ deployment }) => deployment)), [[first, corrected], [corrected]])
})

test('an open call to a provider keeps its binding in a move', () => {
  const stored = name => committed.cases.find(vector => vector.name === name)
  const open = name => advancedReplay(committed.plans[stored(name).from], sources)(stored(name).history, stored(name).admission,
    bytes(stored(name).payloads)).outstanding.map(({ effect }) => effect).sort()
  // The claim names no child, and the new deployment has another provider
  // for its slot: in flight, uncertain, and with another plan as well.
  for (const name of ['uncertain write and a deployment with another provider for it', 'write in flight and a deployment with another provider for it',
    'uncertain write, another plan and a deployment with another provider for it']) {
    assert.deepEqual(reason(name), [false, { reason: 'BINDING_CHANGED', effects: open(name) }], name)
    assert.equal(open(name).length, 1)
    const { bindings: { from, to }, history } = stored(name)
    assert.deepEqual([from.payments, to.payments], [{ provider: 'payments' }, { provider: 'payments two' }])
    assert.equal(history.events.findLast(event => event.kind === 'claimed').delivery.child, undefined)
  }
  // A provider and then a workflow are two bindings. Every such call is
  // named, in the order of the effect IDs.
  const both = 'two uncertain calls to a provider and a deployment with a workflow for their slot'
  assert.deepEqual(reason(both), [false, { reason: 'BINDING_CHANGED', effects: open(both) }])
  assert.equal(open(both).length, 2)
  assert.deepEqual([stored(both).bindings.from.review, Object.keys(stored(both).bindings.to.review)], [{ provider: 'review' }, ['workflow']])
  // The same provider for the slot: the binding of another slot may change.
  const kept = stored('uncertain write and a deployment that keeps its provider')
  assert.deepEqual([kept.expected.allowed, kept.expected.proof.open, kept.bindings.from.payments, kept.bindings.to.payments],
    [true, open(kept.name), { provider: 'payments' }, { provider: 'payments' }])
  assert.notDeepEqual(kept.bindings.from.review, kept.bindings.to.review)
  // An attempt that is fenced as not started is no open attempt.
  const fenced = stored('write fenced as not started and a deployment with another provider for it')
  assert.deepEqual([fenced.expected.allowed, fenced.expected.proof.open, fenced.history.events.map(event => event.kind)],
    [true, [], ['claimed', 'uncertain', 'fencedNotStarted']])

  // Every case gives its verdict from what it holds. Without the bindings
  // the check does not apply the rule, and the plans allow each of them.
  const withBindings = committed.cases.filter(vector => vector.bindings)
  assert.equal(withBindings.length, 6)
  for (const { name, from, to, deployment: next, bindings, history, admission, payloads, expected } of withBindings) {
    const run = { history, admission, payloads: bytes(payloads) }
    const { allowed, proof, digest: proofDigest, divergence } = check(run, committed.plans[from], committed.plans[to], { deployment: next, bindings })
    assert.deepEqual(allowed ? { allowed, proof, digest: proofDigest } : { allowed, divergence }, expected, name)
    assert.equal(check(run, committed.plans[from], committed.plans[to], { deployment: next }).allowed, true, name)
    // A slot without a binding counts as changed.
    const { payments, review, ...rest } = bindings.to
    const unknown = check(run, committed.plans[from], committed.plans[to], { deployment: next, bindings: { from: bindings.from, to: rest } })
    assert.deepEqual([unknown.allowed, unknown.divergence], expected.proof?.open.length === 0 ? [true, undefined] :
      [false, { reason: 'BINDING_CHANGED', effects: open(name) }], name)
  }
  // The rule comes last: a difference between the plans is reported first.
  const uncertain = stored('uncertain write and a deployment with another provider for it')
  const doc = readWorkflow(readFileSync(new URL('../examples/orders/workflow.yaml', import.meta.url), 'utf8'))
  doc.steps.charge.input = { object: { order: { from: '/input/order' }, amount: { value: 7 } } }
  const run = { history: uncertain.history, admission: uncertain.admission, payloads: bytes(uncertain.payloads) }
  assert.deepEqual(check(run, committed.plans.orders, compilePlan(JSON.stringify(doc), locked), { deployment: uncertain.deployment, bindings: uncertain.bindings }).divergence,
    { step: 'charge', itemPath: [], reason: 'CALLS_CHANGED' })

  // A claim that names a child is no call to a provider: its slot may get
  // another workflow or a provider while it is open.
  for (const name of ['same plan and a deployment that binds the slot to a provider', 'same plan and another deployment, with an uncertain start']) {
    const { from, to, deployment: next, history, admission, payloads, expected } = stored(name)
    const [last] = history.events.filter(event => event.kind === 'claimed').slice(-1)
    assert.ok(last.delivery.child, name)
    const inForce = admission.current?.deployment ?? history.deployment
    const bindings = { from: slotBindings(committed.plans[from], {}, {}), to: slotBindings(committed.plans[to], {}, { review: 'other' }) }
    assert.notDeepEqual(bindingsOf(inForce).review, bindingsOf(next).review, name)
    assert.deepEqual(check({ history, admission, payloads: bytes(payloads) }, committed.plans[from], committed.plans[to], { deployment: next, bindings }),
      expected, name)
  }

  // The proof says nothing of the bindings, so replay and an audit without
  // the deployments accept a record of a move that broke the rule.
  const [twice, mirrored] = committed.trees.refused.filter(({ error }) => error.startsWith('BINDING_CHANGED'))
  for (const record of [twice, mirrored]) {
    assert.doesNotThrow(() => replayed(record))
    assert.doesNotThrow(() => audited(record))
    assert.throws(() => audited(record, bindingsOf), { message: 'BINDING_CHANGED 3' })
  }
  // The charge went out twice: the provider of the new deployment had
  // never seen the first attempt.
  assert.deepEqual(twice.history.events.map(event => event.kind + (event.delivery ? ' ' + event.delivery.attempt : '')),
    ['claimed 1', 'uncertain 1', 'migrated', 'fencedNotStarted 1', 'claimed 2', 'succeeded 2', 'returned'])
  // A lookup of a child was taken as evidence for a call to a provider.
  const fence = mirrored.history.events.find(event => event.kind === 'fencedNotStarted')
  assert.deepEqual([fence.delivery.child, JSON.parse(mirrored.payloads[fence.evidence]).found], [undefined, false])
  // The synthetic host does neither: its move is checked with the
  // bindings, and it looks up a child only for a claim that names one.
  const tree = hostTree(committed.plans.orders, { order: 'A1', amount: 300 }, { workflows: {}, sources })
  const sent = tree.parent.claim()
  tree.parent.append({ kind: 'uncertain', delivery: sent })
  assert.deepEqual(tree.move(committed.plans.orders, digest('other'), { review: committed.plans.review }).divergence,
    { reason: 'BINDING_CHANGED', effects: [sent.effect] })
  assert.throws(() => tree.lookup(sent), { message: 'NO_CHILD' })
  assert.equal(tree.move(committed.plans.orders, digest('other'), {}, { payments: 'payments two' }).allowed, true)
})

test('the deployment of a move is admitted as for a new run, before the check', () => {
  const bundle = name => committed.plans[name]
  const { admissions } = committed.trees
  assert.deepEqual(admissions.map(({ name, reasons }) => [name, reasons]), [
    ['workflow that provides what the slot requires', []],
    ['workflow of another contract', ['WRONG_PORT review']],
    ['the workflow itself', ['CYCLE review', 'WRONG_PORT review']],
    ['workflow for a slot that the plan has not', ['UNKNOWN_SLOT desk']]])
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
  assert.equal(tree.move(bundle('orders told'), digest('told'), { review: bundle('review reworded') }).allowed, true)
  assert.deepEqual(tree.move(bundle('orders'), digest('told')).divergence, { reason: 'DEPLOYMENT_REFUSED', reasons: ['PLAN_MISMATCH'] })
  assert.equal(tree.start(call).admission.revision, bundle('review reworded').revision)
})

test('the synthetic host starts what the deployment in force binds, and keeps a child that exists', () => {
  const bundle = name => committed.plans[name]
  const corrected = digest('corrected')
  const tree = hostTree(bundle('two reviews'), { order: 'A1', amount: 300 }, { workflows: { review: bundle('review') }, sources })
  const one = tree.parent.claim()
  const first = tree.start(one)
  // The second call is claimed before the move and starts after it.
  const two = tree.parent.claim()
  // A move that the check refuses changes nothing.
  assert.deepEqual(tree.move(bundle('two reviews'), started, { review: bundle('review reworded') }).divergence, { reason: 'SAME_PLAN' })
  assert.equal(tree.parent.admission.current, undefined)
  assert.equal(tree.move(bundle('two reviews'), corrected, { review: bundle('review reworded') }).allowed, true)
  assert.deepEqual(tree.parent.admission.current, { revision: bundle('two reviews').revision, deployment: corrected })
  const second = tree.start(two)
  // A second delivery of the first claim finds the same child.
  assert.equal(tree.start(one), first)
  assert.deepEqual([first, second].map(run => [run.admission.revision, run.admission.deployment]),
    [[bundle('review').revision, started], [bundle('review reworded').revision, corrected]])
  // The child moves by its own check. The parent is not asked.
  const events = tree.parent.history.events.length
  assert.deepEqual(tree.moveChild(one, bundle('review other contract'), corrected).divergence, { reason: 'CONTRACT_CHANGED' })
  assert.equal(tree.moveChild(one, bundle('review reworded'), corrected).allowed, true)
  assert.equal(tree.parent.history.events.length, events)
  assert.deepEqual(tree.runs.get(one.child).admission.parent, first.admission.parent)
  assert.ok(startedBy(one, tree.runs.get(one.child).admission.parent))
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
