// How a call to a workflow starts it and takes its result. See docs/children.md.
import { isDeepStrictEqual } from 'node:util'
import { childExecution } from './history.mjs'

// Admit the run that a committed claim asks for. The host pins the plan
// revision and the deployment. Starting twice gives the same execution.
export function childAdmission({ execution, revision, step, itemPath, effect, child }, { plan, deployment, input }) {
  if (child !== childExecution(effect)) throw Error('WRONG_CHILD')
  return { execution: child, revision: plan, deployment, input, parent: { execution, revision, step, itemPath, effect } }
}

// Whether the run found under the ID of a child is the one this call
// started. `header` is the `parent` of that run. A run that nothing called
// has none.
export const startedBy = ({ execution, revision, step, itemPath, effect }, header) =>
  isDeepStrictEqual(header, { execution, revision, step, itemPath, effect })

// What the parent records when another run has the ID of its child. It does
// not wait for that run.
export const wrongChild = { classification: 'permanent', code: 'WRONG_CHILD' }

// The outcome a finished child gives to the step that called it.
export function childOutcome({ status, value }) {
  if (status === 'returned') return { value }
  const permanent = code => ({ value: value ?? {}, failure: { classification: 'permanent', code } })
  if (status === 'cancelled') return permanent('cancelled')
  if (status !== 'terminated') throw Error('CHILD_OPEN')
  const { fault, code } = value
  if (!fault) return { value: value.value, failure: { classification: 'declared', code } }
  return fault === 'evaluation' ? permanent(code) : { value, failure: { classification: fault, code } }
}

// Each claim of a record that names a child, with what was in force for
// the run between that claim and the event that settles the call: the plan
// revision and the deployment of the header, or of a move, in order. For a
// call that is not settled it is all that was in force since the claim.
export function childClaims({ revision, deployment, events }) {
  const periods = [{ from: 0, revision, deployment }, ...events.flatMap((event, index) =>
    event.kind === 'migrated' ? [{ from: index, revision: event.to, deployment: event.deployment }] : [])]
  return events.flatMap((event, index) => {
    if (event.kind !== 'claimed' || !event.delivery.child) return []
    const settled = events.findIndex((later, at) => at > index && ['succeeded', 'failed'].includes(later.kind) &&
      later.delivery.effect === event.delivery.effect)
    const end = settled < 0 ? events.length : settled
    const inForce = periods.filter(({ from }, i) => from < end && (periods[i + 1]?.from ?? Infinity) > index)
      .map(({ revision, deployment }) => ({ revision, deployment }))
    return [{ delivery: event.delivery, inForce }]
  })
}

// The slot of the call that a delivery belongs to.
function slotOf(bundle, { step, itemPath }) {
  if (!bundle) throw Error('UNKNOWN_PLAN')
  const node = bundle.plan.nodes.find(node => node.id === step)
  return node?.parallel ? node.parallel[Object.keys(node.parallel).sort()[itemPath[0]]]?.slot : node?.slot
}

// Check a run against the record of its parent. `parent` and `child` are
// the two histories. The record must ask for the run. The claim that
// started it is the last one that names it: an earlier one was fenced after
// a lookup that found no run, and a fenced claim starts nothing. The
// deployment in the header of the run must have been in force for the
// parent between that claim and the event that settles the call. `plans`
// by revision and `bindings`, what a deployment binds to each slot of a
// plan, are for an auditor who has the deployments. The run must then be
// the workflow that such a deployment binds to the slot of the call.
export function auditChild(parent, child, { plans, bindings } = {}) {
  const claim = childClaims(parent).findLast(({ delivery }) => delivery.child === child.execution)
  if (!claim || !startedBy(claim.delivery, child.parent)) throw Error('WRONG_CHILD')
  if (parent.events.some(event => event.kind === 'fencedNotStarted' && event.delivery.delivery === claim.delivery.delivery)) throw Error('FENCED_CHILD')
  const inForce = claim.inForce.filter(({ deployment }) => deployment === child.deployment)
  if (!inForce.length) throw Error('WRONG_DEPLOYMENT')
  const starts = ({ revision, deployment }) =>
    isDeepStrictEqual(bindings(deployment, revision)?.[slotOf(plans.get(revision), claim.delivery)], { workflow: child.revision })
  if (bindings && !inForce.some(starts)) throw Error('WRONG_WORKFLOW')
}

// The runs a history started, in the order of their first claim.
export const childRuns = ({ events }) => [...new Map(events.filter(event => event.kind === 'claimed' && event.delivery.child)
  .map(({ delivery: { child, step, itemPath } }) => [child, { execution: child, step, itemPath }])).values()]
