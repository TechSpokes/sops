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
// the first claim.
export function afterNotStarted({ maxAttempts, backoff, deadlineMs }, { attempt, elapsedMs }) {
  const { initialMs, factor, maxMs } = backoff
  const delayMs = Math.min(maxMs, initialMs * Math.min(factor ** (attempt - 1), Number.MAX_VALUE))
  if (attempt >= maxAttempts || elapsedMs + delayMs > deadlineMs)
    return { kind: 'failed', classification: 'transient', code: 'RETRY_EXHAUSTED' }
  return { kind: 'fencedNotStarted', delayMs }
}
