// How a call to a workflow starts it and takes its result. See docs/children.md.
import { isDeepStrictEqual } from 'node:util'
import { advancedReplay } from './advanced.mjs'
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

// Check a run against the record of its parent. Each of the two is a run
// with `history`, `admission` and `payloads`. The record must ask for the
// run. The claim that started it is the last one that names it and was not
// fenced: a fence follows a lookup that found no run. The deployment in the
// header of the run must have been in force for the parent between that
// claim and the event that settles the call.
// `plans` by revision and `sources` are for an auditor who has the plans.
// The run must then have got the input of the call, and the parent must
// have recorded what the run ended with. `bindings`, what a deployment
// binds to each slot of a plan, are for one who has the deployments. The
// run must then be the workflow that such a deployment binds to the slot.
export function auditChild(parent, child, { plans, sources, bindings } = {}) {
  const { events } = parent.history
  const fenced = ({ delivery }) => events.some(event => event.kind === 'fencedNotStarted' && event.delivery.delivery === delivery.delivery)
  const claim = childClaims(parent.history).findLast(claim => claim.delivery.child === child.history.execution && !fenced(claim))
  if (!claim || !startedBy(claim.delivery, child.history.parent)) throw Error('WRONG_CHILD')
  const inForce = claim.inForce.filter(({ deployment }) => deployment === child.history.deployment)
  if (!inForce.length) throw Error('WRONG_DEPLOYMENT')
  if (plans && sources) {
    const read = ({ history, admission, payloads }, hooks) => {
      const bundle = plans.get(admission.current?.revision ?? history.revision)
      if (!bundle) throw Error('UNKNOWN_PLAN')
      return advancedReplay(bundle, sources)(history, admission, payloads, hooks)
    }
    const load = ({ payloads }, key) => JSON.parse(payloads.get(key))
    const { effect } = claim.delivery
    // What the call sent is what the child was started with.
    let input
    read(parent, { onBatch({ calls }) {
      for (const call of calls) if (call.effect === effect) input = call.input
    } })
    if (!isDeepStrictEqual(load(child, child.history.input), input)) throw Error('WRONG_CHILD')
    // What the parent took is what the child ended with. An answer that
    // cannot be used has no payload to compare.
    const settled = events.find(event => ['succeeded', 'failed'].includes(event.kind) && event.delivery.effect === effect)
    if (settled && settled.classification !== 'invalidOutput') {
      const { status, value } = read(child)
      const { value: taken, failure } = status === 'pending' || status === 'cancelling' ? {} : childOutcome({ status, value })
      const same = settled.kind === (failure ? 'failed' : 'succeeded') && settled.classification === failure?.classification &&
        settled.code === failure?.code && isDeepStrictEqual(load(parent, settled.payload), taken)
      if (!same) throw Error('WRONG_CHILD')
    }
  }
  const starts = ({ revision, deployment }) =>
    isDeepStrictEqual(bindings(deployment, revision)?.[slotOf(plans.get(revision), claim.delivery)], { workflow: child.history.revision })
  if (bindings && !inForce.some(starts)) throw Error('WRONG_WORKFLOW')
}

// The runs a history started, in the order of their first claim.
export const childRuns = ({ events }) => [...new Map(events.filter(event => event.kind === 'claimed' && event.delivery.child)
  .map(({ delivery: { child, step, itemPath } }) => [child, { execution: child, step, itemPath }])).values()]
