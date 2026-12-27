// Ask a provider what became of an uncertain write, and when to try again.
// See docs/writes.md.

// The call that asks for the status. A read, so it may be repeated.
export const statusRequest = ({ reconcile, businessKey }) => ({ operation: reconcile, input: { key: businessKey } })

// The event that a status report justifies for an uncertain effect. `valid`
// checks a value against a locked schema. The caller stores `value` as the
// payload and `evidence` as the evidence. Undefined leaves the effect uncertain.
export function settlement({ operation, reconcile }, report, valid) {
  if (!valid(reconcile.output, report)) throw Error('INVALID_REPORT')
  const { status, output } = report
  if (status === 'completed') {
    if (!valid(operation.output, output)) throw Error('INVALID_REPORT')
    return { kind: 'succeeded', value: output, evidence: report }
  }
  if (status === 'notStarted') return { kind: 'fencedNotStarted', evidence: report }
  if (status !== 'unknown') throw Error('INVALID_REPORT')
}

// Decide what follows once it is proven that an attempt had no effect. Never
// call this for an uncertain effect. `elapsedMs` counts from the first claim.
export function afterNotStarted({ maxAttempts, backoff, deadlineMs }, { attempt, elapsedMs }) {
  const { initialMs, factor, maxMs } = backoff
  const delayMs = Math.min(maxMs, initialMs * factor ** (attempt - 1))
  if (attempt >= maxAttempts || elapsedMs + delayMs > deadlineMs)
    return { kind: 'failed', classification: 'transient', code: 'RETRY_EXHAUSTED' }
  return { kind: 'fencedNotStarted', delayMs }
}
