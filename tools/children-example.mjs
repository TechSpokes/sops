// A synthetic host that runs a parent and its children in one process.
// Every run is an ordinary fixture with its own history.
import { fixture } from './advanced-example.mjs'
import { childAdmission, childOutcome, startedBy, wrongChild } from './children.mjs'
import { checkMigration, migrate } from './migrate.mjs'
import { digest } from './plan.mjs'

export const deployment = digest('orders deployment')

// `workflows` maps each slot that is bound to a workflow to its bundle.
export function hostTree(bundle, input, { workflows, sources, execution = 'order-A1' }) {
  // A deployment pins the plan of the parent and what its slots are bound to.
  const deployments = new Map([[deployment, { bundle, workflows }]])
  let parent = fixture(input, bundle, deployment, { sources, execution, children: new Set(Object.keys(workflows)) })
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
  // Deliver a committed claim. A second delivery finds the same child. One
  // that a lookup has ruled out starts nothing.
  function start(delivery) {
    if (!runs.has(delivery.child)) {
      if (delivery.attempt <= (refused.get(delivery.child) ?? 0)) throw Error('LATE_START')
      const request = parent.read().outstanding.find(({ effect }) => effect === delivery.effect)
      const { child, deployment } = bound(delivery)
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
    const header = run.admission.parent
    if (!startedBy(delivery, header)) return parent.settle(delivery, { execution: delivery.child, parent: header ?? null }, wrongChild)
    const { value, failure } = childOutcome(run.read())
    return parent.settle(delivery, value, failure)
  }
  // An uncertain start is settled by looking for the child. Another run
  // under its ID is not the child, and the call ends at once. The same
  // commit that finds no run refuses this attempt from now on.
  function lookup(delivery) {
    if (childOf(delivery)) return true
    if (runs.has(delivery.child)) report(delivery)
    else {
      refused.set(delivery.child, delivery.attempt)
      parent.append({ kind: 'fencedNotStarted', delivery, evidence: parent.store({ execution: delivery.child, attempt: delivery.attempt, found: false }) })
    }
    return false
  }
  // Cancellation reaches the children of this parent and no other run.
  function cancel() {
    const calls = parent.history.events.filter(event => event.kind === 'claimed' && event.delivery.child).map(event => event.delivery)
    parent.append({ kind: 'cancelRequested' })
    for (const run of new Set(calls.map(childOf))) if (run?.read().status === 'pending') run.append({ kind: 'cancelRequested' })
  }
  // Move the parent to another plan, another deployment or both, if the
  // check allows it. `workflows` is what the new deployment binds. Without
  // it the bindings stay. A started child is kept as it is. A child that is
  // admitted from now on is what the new deployment binds. Returns the
  // verdict.
  function move(to, next, workflows) {
    const { history, admission, payloads } = parent
    const current = deployments.get(admission.current?.deployment ?? admission.deployment)
    const verdict = checkMigration(history, admission, current.bundle, to, { payloads, sources, deployment: next })
    if (verdict.allowed) {
      workflows ??= deployments.get(next)?.workflows ?? current.workflows
      deployments.set(next, { bundle: to, workflows })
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
