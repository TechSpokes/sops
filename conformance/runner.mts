import { readFileSync } from 'node:fs'

type State = {
  phase: string, version: number, execution: string, effect: string,
  deliveries: string[], attempt: number, receipt?: string, cancelRequested?: boolean
}
type Observation = {
  kind: string, execution: string, effect: string, attempt?: number,
  delivery?: string, receipt?: string
}
type Input =
  | { plan: { kind: 'write' }, prior: State, event: Observation }
  | { plan: { kind: 'join' }, prior: { slots: (string|null)[] }, event: { index: number, value: string } }
  | { plan: { kind: 'integer'|'time', threshold: string }, prior: object, event: { value?: string } }
  | { plan: { yes: string, no: string }, prior: { step: string }, event: { approved: unknown } }

function result(state: object, error?: string, effects: object[] = []) {
  return { state, effects, errors: error ? [error] : [] }
}

function write(prior: State, e: Observation) {
  const s = structuredClone(prior)
  const fail = (code: string) => result(prior, code)
  const advance = (phase: string, effects: object[] = []) =>
    Number.isSafeInteger(s.version + 1)
      ? result({ ...s, phase, version: s.version + 1 }, undefined, effects)
      : fail('VERSION_LIMIT')
  if (s.execution !== e.execution || s.effect !== e.effect) return fail('WRONG_EFFECT')
  if (e.kind === 'cancel') {
    if (s.cancelRequested || s.phase === 'completed') return result(s)
    s.cancelRequested = true
    return advance(s.phase === 'pending' ? 'cancelled' : 'uncertain')
  }
  if (e.kind === 'claim') {
    if (s.phase !== 'pending') return fail('NOT_PENDING')
    if (typeof e.delivery !== 'string' || !e.delivery || s.deliveries.includes(e.delivery)) return fail('INVALID_DELIVERY')
    s.deliveries.push(e.delivery)
    s.attempt++
    return advance('claimed', [{ execution: s.execution, effect: s.effect, attempt: s.attempt, delivery: e.delivery }])
  }
  if (!s.attempt || e.attempt !== s.attempt || e.delivery !== s.deliveries.at(-1)) return fail('STALE_OBSERVATION')
  if (e.kind === 'unknown') {
    if (s.phase === 'claimed') return advance('uncertain')
    if (s.phase === 'uncertain') return result(s)
  }
  if (e.kind === 'confirmed') {
    if (s.phase === 'completed' && e.receipt === s.receipt) return result(s)
    if (['claimed','uncertain'].includes(s.phase)) {
      if (typeof e.receipt !== 'string' || !e.receipt) return fail('INVALID_RECEIPT')
      s.receipt = e.receipt
      return advance('completed')
    }
  }
  if (e.kind === 'fencedNotStarted' && s.phase === 'uncertain') return advance(s.cancelRequested ? 'cancelled' : 'pending')
  return fail('INVALID_TRANSITION')
}

function canonical(value: unknown, kind: string) {
  if (typeof value !== 'string') return false
  if (kind === 'integer') return /^(0|-?[1-9]\d*)$/.test(value) && Number.isSafeInteger(Number(value))
  return /^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}

function transition(input: Input) {
  const { plan, prior, event } = input
  if ('yes' in plan && 'step' in prior && prior.step === 'decide') {
    const approved = 'approved' in event ? event.approved : undefined
    return typeof approved === 'boolean' ? result({ step: approved ? plan.yes : plan.no }) : result(prior, 'EXPECTED_BOOLEAN')
  }
  if ('kind' in plan && plan.kind === 'write' && 'phase' in prior && 'kind' in event) return write(prior, event)
  if ('kind' in plan && plan.kind === 'join' && 'slots' in prior && 'index' in event) {
    const slots = prior.slots.slice()
    const { index, value } = event
    if (!Number.isSafeInteger(index) || index < 0 || index >= slots.length) return result(prior, 'INVALID_INDEX')
    if (typeof value !== 'string') return result(prior, 'INVALID_VALUE')
    if (slots[index] !== null) return result(prior, slots[index] === value ? undefined : 'CONFLICT')
    slots[index] = value
    return result({ slots }, undefined, slots.includes(null) ? [] : [{ joined: slots }])
  }
  if ('threshold' in plan) {
    if (!('value' in event)) return result(prior, 'MISSING_VALUE')
    const { value } = event
    if (typeof value !== 'string' || !canonical(value, plan.kind) || !canonical(plan.threshold, plan.kind))
      return result(prior, 'INVALID_VALUE')
    const reached = plan.kind === 'integer' ? Number(value) >= Number(plan.threshold) : Date.parse(value) >= Date.parse(plan.threshold)
    return result({ reached })
  }
  throw Error('Unsupported input')
}

const batch = JSON.parse(readFileSync(0, 'utf8'))
if (batch.version !== '1.0.0') throw Error('Unsupported version')
process.stdout.write(JSON.stringify(batch.cases.map(transition)))
