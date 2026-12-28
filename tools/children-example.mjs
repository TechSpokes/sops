// A synthetic host that runs a parent and its children in one process.
// Every run is an ordinary fixture with its own history.
import { fixture } from './advanced-example.mjs'
import { childAdmission, childOutcome, startedBy, wrongChild } from './children.mjs'
import { usableSchemas } from './locked-schemas.mjs'
import { checkMigration, migrate } from './migrate.mjs'
import { digest } from './plan.mjs'
import { isDeepStrictEqual } from 'node:util'

export const deployment = digest('orders deployment')

// What a deployment binds to each slot of a plan: the workflow for the slot,
// or else a provider. `providers` names the provider of a slot. A slot
// without a name there has the provider that is called like the slot.
export function slotBindings({ plan }, workflows, providers = {}) {
  // A pure check is evaluated in place. Its slot has no binding.
  const slots = plan.nodes.flatMap(node => node.parallel ? Object.values(node.parallel) : [node])
    .filter(({ slot, operation }) => slot && operation.effects !== 'pure').map(({ slot }) => slot)
  return Object.fromEntries([...new Set(slots)].sort().map(slot =>
    [slot, workflows[slot] ? { workflow: workflows[slot].revision } : { provider: providers[slot] ?? slot }]))
}

// Why a deployment of this host cannot run a plan, as preparation would
// say it for a package. A workflow must provide exactly what its slot
// requires, and no workflow calls itself. Children here call providers
// only, so no longer chain can arise.
export function admitDeployment({ plan, revision }, workflows) {
  const calls = plan.nodes.flatMap(node => node.parallel ? Object.values(node.parallel) : [node]).filter(({ slot }) => slot)
  return Object.entries(workflows).flatMap(([slot, child]) => {
    const call = calls.find(call => call.slot === slot && call.operation.effects !== 'pure')
    if (!call) return ['UNKNOWN_SLOT ' + slot]
    return [...(child.revision === revision ? ['CYCLE ' + slot] : []),
      ...(isDeepStrictEqual(child.plan.provides, call.operation) ? [] : ['WRONG_PORT ' + slot])]
  }).sort()
}

// `workflows` maps each slot that is bound to a workflow to its bundle, and
// `providers` each other slot to the name of its provider. `deployment` is
// the revision of the deployment that the run starts under.
export function hostTree(bundle, input, { workflows, providers, sources, execution = 'order-A1', deployment: first = deployment }) {
  // A deployment pins the plan of the parent and what its slots are bound to.
  const deployments = new Map([[first, { bundle, workflows, providers }]])
  let parent = fixture(input, bundle, first, { sources, execution, children: new Set(Object.keys(workflows)) })
  const runs = new Map()
  // The plan that each started run is under.
  const plans = new Map()
  const refused = new Map()

  // The workflow that a call starts and the deployment that binds it: the
  // one in force for the parent when the child is admitted. A child that
  // exists is kept, whatever the parent has moved to since.
  function bound(delivery) {
    const revision = parent.admission.current?.deployment ?? parent.admission.deployment
    const { bundle, workflows } = deployments.get(revision)
    return { deployment: revision, child: workflows[bundle.plan.nodes.find(node => node.id === delivery.step).slot] }
  }
  // Refuse an attempt that started no child, in the commit that found no
  // run under its ID. The record takes `uncertain` first if it has not got
  // it, because only an uncertain attempt can be fenced.
  function refuse(delivery) {
    refused.set(delivery.child, delivery.attempt)
    if (!parent.history.events.some(event => event.kind === 'uncertain' && event.delivery.delivery === delivery.delivery))
      parent.append({ kind: 'uncertain', delivery })
    parent.append({ kind: 'fencedNotStarted', delivery, evidence: parent.store({ execution: delivery.child, attempt: delivery.attempt, found: false }) })
  }
  // Deliver a committed claim. A second delivery finds the same child. One
  // that a lookup has ruled out starts nothing. Under a deployment with a
  // provider for the slot a claim that names a child starts none either: a
  // child that exists is kept, and otherwise the attempt is refused. The
  // parent then claims again, and that claim names no child.
  function start(delivery) {
    if (!runs.has(delivery.child)) {
      if (delivery.attempt <= (refused.get(delivery.child) ?? 0)) throw Error('LATE_START')
      const request = parent.read().outstanding.find(({ effect }) => effect === delivery.effect)
      const { child, deployment } = bound(delivery)
      if (!child) return refuse(delivery)
      const admission = childAdmission(delivery, { plan: child.revision, deployment })
      runs.set(delivery.child, fixture(request.input, child, deployment,
        { sources, execution: admission.execution, parent: admission.parent }))
      plans.set(delivery.child, child)
    }
    return runs.get(delivery.child)
  }
  // A run that exists under the ID of the child before the call is
  // delivered, and that nothing called.
  function occupy(delivery, input) {
    const { child, deployment } = bound(delivery)
    runs.set(delivery.child, fixture(input, child, deployment, { sources, execution: delivery.child }))
    return runs.get(delivery.child)
  }
  // The child of a call: the run under its ID that this call started.
  // Another run under that ID is not a child of this parent.
  function childOf(delivery) {
    const run = runs.get(delivery.child)
    return run && startedBy(delivery, run.admission.parent) ? run : undefined
  }
  // Pass the result on. Returns false when the parent has it already. A run
  // that this call did not start ends the call at once.
  function report(delivery) {
    const run = start(delivery)
    if (!run) return false
    const header = run.admission.parent
    if (!startedBy(delivery, header)) return parent.settle(delivery, { execution: delivery.child, parent: header ?? null }, wrongChild)
    const { value, failure } = childOutcome(run.read())
    // A result that does not fit the contract of the slot is an answer
    // that cannot be used, as from a provider. A child has no status
    // operation, so the call ends there.
    const { bundle } = deployments.get(parent.admission.current?.deployment ?? parent.admission.deployment)
    const request = parent.read().outstanding?.find(({ effect }) => effect === delivery.effect)
    if (request && !['1.0.0', '1.1.0'].includes(bundle.plan.schemaVersion) && (!failure || failure.classification === 'declared')) {
      const { output, errors } = request.operation
      const schemas = usableSchemas(bundle.plan, sources)
      const fits = failure ? Object.hasOwn(errors, failure.code) && schemas.validate(errors[failure.code].$ref, value) :
        schemas.validate(output.$ref, value)
      if (!fits) return parent.settle(delivery, {}, { classification: 'invalidOutput', code: failure ? 'INVALID_ERROR' : 'INVALID_OUTPUT' })
    }
    return parent.settle(delivery, value, failure)
  }
  // An uncertain start is settled by looking for the child. Another run
  // under its ID is not the child, and the call ends at once. The same
  // commit that finds no run refuses this attempt from now on. Only a claim
  // that names a child is settled so: another one was sent to a provider.
  function lookup(delivery) {
    if (!delivery.child) throw Error('NO_CHILD')
    if (childOf(delivery)) return true
    if (runs.has(delivery.child)) report(delivery)
    else refuse(delivery)
    return false
  }
  // Cancellation reaches the children of this parent and no other run.
  function cancel() {
    const calls = parent.history.events.filter(event => event.kind === 'claimed' && event.delivery.child).map(event => event.delivery)
    parent.append({ kind: 'cancelRequested' })
    for (const run of new Set(calls.map(childOf))) if (run?.read().status === 'pending') run.append({ kind: 'cancelRequested' })
  }
  // Move the parent to another plan, another deployment or both.
  // `workflows` and `providers` are what the new deployment binds. Without
  // them the bindings stay. The deployment is admitted first, as for a new
  // run, and a refusal there refuses the move with every reason. Then the
  // check decides. It is given what both deployments bind, so an open call
  // to a provider keeps its binding. A started child is kept as it is. A
  // child that is admitted from now on is what the new deployment binds.
  // Returns the verdict.
  function move(to, next, workflows, providers) {
    const { history, admission, payloads } = parent
    const current = deployments.get(admission.current?.deployment ?? admission.deployment)
    workflows ??= deployments.get(next)?.workflows ?? current.workflows
    providers ??= deployments.get(next)?.providers ?? current.providers
    // A deployment holds one plan for this workflow.
    const reasons = [...(deployments.has(next) && deployments.get(next).bundle.revision !== to.revision ? ['PLAN_MISMATCH'] : []),
      ...admitDeployment(to, workflows)]
    if (reasons.length) return { allowed: false, divergence: { reason: 'DEPLOYMENT_REFUSED', reasons } }
    const bindings = { from: slotBindings(current.bundle, current.workflows, current.providers), to: slotBindings(to, workflows, providers) }
    const verdict = checkMigration(history, admission, current.bundle, to, { payloads, sources, deployment: next, bindings })
    if (verdict.allowed) {
      deployments.set(next, { bundle: to, workflows, providers })
      parent = fixture(input, to, next, { sources, children: new Set(Object.keys(workflows)),
        resume: { ...migrate(history, admission, { to: to.revision, deployment: next, proof: verdict.digest }), payloads } })
    }
    return verdict
  }
  // Move the child of a call. Its caller is not asked and records nothing.
  function moveChild(delivery, to, next) {
    const { history, admission, payloads } = childOf(delivery)
    const verdict = checkMigration(history, admission, plans.get(delivery.child), to, { payloads, sources, deployment: next })
    if (verdict.allowed) {
      plans.set(delivery.child, to)
      runs.set(delivery.child, fixture(undefined, to, next,
        { sources, resume: { ...migrate(history, admission, { to: to.revision, deployment: next, proof: verdict.digest }), payloads } }))
    }
    return verdict
  }
  return { get parent() { return parent }, runs, start, occupy, report, lookup, cancel, move, moveChild }
}
