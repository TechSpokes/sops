// A synthetic host that runs a parent and its children in one process.
// Every run is an ordinary fixture with its own history.
import { fixture } from './advanced-example.mjs'
import { childAdmission, childOutcome, startedBy, wrongChild } from './children.mjs'
import { digest } from './plan.mjs'

export const deployment = digest('orders deployment')

// `workflows` maps each slot that is bound to a workflow to its bundle.
export function hostTree(bundle, input, { workflows, sources, execution = 'order-A1' }) {
  const children = new Set(Object.keys(workflows))
  const slotOf = step => bundle.plan.nodes.find(node => node.id === step).slot
  const parent = fixture(input, bundle, deployment, { sources, execution, children })
  const runs = new Map()
  const refused = new Map()

  // Deliver a committed claim. A second delivery finds the same child. One
  // that a lookup has ruled out starts nothing.
  function start(delivery) {
    if (!runs.has(delivery.child)) {
      if (delivery.attempt <= (refused.get(delivery.child) ?? 0)) throw Error('LATE_START')
      const request = parent.read().outstanding.find(({ effect }) => effect === delivery.effect)
      const child = workflows[slotOf(delivery.step)]
      const admission = childAdmission(delivery, { plan: child.revision, deployment })
      runs.set(delivery.child, fixture(request.input, child, deployment,
        { sources, execution: admission.execution, parent: admission.parent }))
    }
    return runs.get(delivery.child)
  }
  // A run that exists under the ID of the child before the call is
  // delivered, and that nothing called.
  function occupy(delivery, input) {
    runs.set(delivery.child, fixture(input, workflows[slotOf(delivery.step)], deployment, { sources, execution: delivery.child }))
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
  return { parent, runs, start, occupy, report, lookup, cancel }
}
