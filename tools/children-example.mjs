// A synthetic host that runs a parent and its children in one process.
// Every run is an ordinary fixture with its own history.
import { fixture } from './advanced-example.mjs'
import { childAdmission, childOutcome } from './children.mjs'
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
  // Pass the result on. Returns false when the parent has it already.
  function report(delivery) {
    const { value, failure } = childOutcome(start(delivery).read())
    return parent.settle(delivery, value, failure)
  }
  // An uncertain start is settled by looking for the child. The same commit
  // that finds none refuses this attempt from now on.
  function lookup(delivery) {
    const found = runs.has(delivery.child)
    if (!found) {
      refused.set(delivery.child, delivery.attempt)
      parent.append({ kind: 'fencedNotStarted', delivery, evidence: parent.store({ execution: delivery.child, attempt: delivery.attempt, found }) })
    }
    return found
  }
  function cancel() {
    parent.append({ kind: 'cancelRequested' })
    for (const run of runs.values()) if (run.read().status === 'pending') run.append({ kind: 'cancelRequested' })
  }
  return { parent, runs, start, report, lookup, cancel }
}
