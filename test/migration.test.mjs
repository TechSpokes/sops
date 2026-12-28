import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { coffee, fixture } from '../tools/advanced-example.mjs'
import { deployment as started, hostTree } from '../tools/children-example.mjs'
import { childOutcome, startedBy } from '../tools/children.mjs'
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
const audited = ({ history, admission, payloads }) =>
  auditMigrations(history, admission, { payloads: bytes(payloads), plans: everyPlan, sources: () => sources })
// Each claim of a call to a workflow with the deployments that were in
// force for the parent from then on.
function claims({ history }) {
  const found = []
  let current = history.deployment
  for (const event of history.events) {
    if (event.kind === 'migrated') {
      current = event.deployment
      for (const claim of found) claim.later.push(current)
    }
    if (event.kind === 'claimed' && event.delivery.child) found.push({ delivery: event.delivery, deployment: current, later: [current] })
  }
  return found
}

test('runs that call each other move one by one', () => {
  const { deployments, runs } = committed.trees
  assert.deepEqual(Object.keys(runs), ['parent moved while its child runs', 'child moved while its parent waits', 'parent and child moved',
    'child and parent moved', 'deployment moved alone', 'child started after its parent has moved to another plan', 'slot bound to a provider after the move',
    'call claimed before the move and started after it', 'call claimed again after the move',
    'call claimed for a workflow and not started, slot bound to a provider after the move'])
  const moves = run => run.history.events.filter(event => event.kind === 'migrated').length
  for (const [name, { parent, children }] of Object.entries(runs)) {
    // Every run replays under its own plan in force and passes the audit.
    for (const run of [parent, ...children]) {
      assert.deepEqual(replayed(run), run.expected, name)
      audited(run)
      assert.notEqual(run.expected.status, 'pending', name)
    }
    // A child is the workflow that a deployment binds to the slot which
    // was in force for the parent at the claim or later. It keeps that plan
    // and that deployment in its header, and its `parent` header names the
    // call as the delivery does.
    for (const child of children) {
      const [first] = claims(parent).filter(({ delivery }) => delivery.child === child.history.execution)
      const { delivery } = first
      assert.equal(delivery.child, childExecution(delivery.effect))
      assert.ok(first.later.includes(child.history.deployment), name)
      assert.equal(child.history.revision, deployments[child.history.deployment].review, name)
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
  const [first, corrected, provided] = Object.keys(deployments)
  assert.equal(first, started)
  assert.deepEqual(Object.values(deployments), [{ review: revision('review') }, { review: revision('review reworded') }, {}])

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
  const provider = tree('slot bound to a provider after the move')
  assert.equal(current(provider.parent).deployment, provided)
  assert.deepEqual(provider.parent.history.events.filter(event => event.kind === 'claimed').map(event => 'child' in event.delivery), [true, false])
  assert.deepEqual([provider.children.length, provider.parent.expected.status], [1, 'returned'])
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
    ['child whose header names the plan that its parent has moved to', 'replay', 'WRONG_CHILD']])
  for (const { name, check: kind, error, ...record } of refused)
    assert.throws(() => kind === 'audit' ? audited(record) : replayed(record), { message: error }, name)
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
