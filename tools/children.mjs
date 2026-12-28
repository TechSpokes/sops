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

// The runs a history started, in the order of their first claim.
export const childRuns = ({ events }) => [...new Map(events.filter(event => event.kind === 'claimed' && event.delivery.child)
  .map(({ delivery: { child, step, itemPath } }) => [child, { execution: child, step, itemPath }])).values()]
