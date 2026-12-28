// Ask a provider what became of an uncertain write, and when to try again.
// See docs/writes.md.
import { isDeepStrictEqual } from 'node:util'

// The call that asks for the status of one attempt.
export const statusRequest = ({ reconcile, businessKey, effect }, { attempt }) =>
  ({ operation: reconcile, input: { key: businessKey, effect, attempt } })

// The event that a status report justifies for an uncertain effect. `valid`
// checks a value against a locked schema. The caller stores `value` as the
// payload and `evidence` as the evidence. Undefined leaves the effect uncertain.
export function settlement(request, report, valid) {
  if (!valid(request.reconcile.output, report)) throw Error('INVALID_REPORT')
  const { status, output, code, value } = report
  const event = status === 'completed' ? { kind: 'succeeded', value: output } :
    status === 'failed' ? { kind: 'failed', classification: 'declared', code, value } :
      status === 'notStarted' ? { kind: 'fencedNotStarted' } : undefined
  if (!event && status !== 'unknown') throw Error('INVALID_REPORT')
  if (report.key !== request.businessKey || (event && !proves(request, event, report, valid))) throw Error('INVALID_REPORT')
  return event && { ...event, evidence: report }
}

// Whether a report is evidence for this event and no other.
export function proves({ operation, reconcile, businessKey }, { kind, classification, code, value }, report, valid) {
  if (!reconcile || !valid(reconcile.output, report) || report.key !== businessKey) return false
  if (kind === 'succeeded')
    return report.status === 'completed' && valid(operation.output, value) && isDeepStrictEqual(report.output, value)
  if (classification === 'declared') return report.status === 'failed' && report.code === code &&
    Object.hasOwn(operation.errors, code) && valid(operation.errors[code], value) && isDeepStrictEqual(report.value, value)
  // A fence, or the end of the retries after one.
  return report.status === 'notStarted'
}

// Decide what follows once it is proven that an attempt had no effect and
// never will. Never call this for an uncertain effect. `elapsedMs` counts from
// the first claim. Without a policy no other attempt is allowed.
export function afterNotStarted(policy, { attempt, elapsedMs }) {
  const exhausted = { kind: 'failed', classification: 'transient', code: 'RETRY_EXHAUSTED' }
  if (!policy) return exhausted
  const { maxAttempts, backoff: { initialMs, factor, maxMs }, deadlineMs } = policy
  const delayMs = Math.min(maxMs, initialMs * Math.min(factor ** (attempt - 1), Number.MAX_VALUE))
  return attempt >= maxAttempts || elapsedMs + delayMs > deadlineMs ? exhausted : { kind: 'fencedNotStarted', delayMs }
}

// What to record when an attempt of a 1.2.0 plan ends without an answer that
// can be used, by the effects its operation declares. `reason` is
// `invalidOutput` for an answer that arrived complete in the success form
// and is not JSON, is too large or does not fit the output schema. Every
// other reason leaves open what happened: `timeout`, `transport`,
// `transient` for an error of the server, and `interrupted`. The events are
// recorded in this order. `then` says what follows: the step takes its
// `fault` edge or the run ends without one, the host claims the next attempt
// (`retry`), asks the status operation (`reconcile`), or the effect stays
// `uncertain` until someone supplies evidence.
export function afterAnswer({ effects, reconcile }, reason, policy, progress) {
  if (!['none', 'read', 'write'].includes(effects)) throw Error('INVALID_EFFECTS')
  const write = effects === 'write'
  const uncertain = { kind: 'uncertain', reason }
  // The call was executed. Only a status report can still supply its output.
  if (reason === 'invalidOutput') return write && reconcile ? { events: [uncertain], then: 'reconcile' } :
    { events: [{ kind: 'failed', classification: 'invalidOutput', code: 'INVALID_OUTPUT' }], then: 'fault' }
  // A write may have happened. It is never sent again without evidence.
  if (write) return { events: [uncertain], then: reconcile ? 'reconcile' : 'uncertain' }
  // Nothing changed, whatever became of the attempt. The contract proves it.
  const next = afterNotStarted(policy, progress)
  return next.kind === 'failed' ? { events: [next], then: 'fault' } : { events: [uncertain, next], then: 'retry' }
}
