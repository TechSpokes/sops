import { begin, transition } from './recovery.mjs'
import { validateCheckpoint } from './checkpoint.mjs'
import { digest } from './canonical.mjs'
import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const schema = path => JSON.parse(readFileSync(new URL('../schemas/' + path + '.schema.json', import.meta.url)))
const ajv = new Ajv({ ownProperties: true })
for (const path of ['execution/1.0.0','history/1.0.0','execution/1.1.0','history/1.1.0']) ajv.addSchema(schema(path))
const formats = new Map(['1.0.0','1.1.0'].map(version =>
  [version, ajv.getSchema('https://example.org/sops/history/' + version)]))

// A child run has one identity for every attempt to start it.
export const childExecution = effect => digest(['sops.child', effect])

// Fold committed observations only. An unresolved claim grants no dispatch rights.
export function replayHistory(history, admission, plan) {
  if (!formats.get(history?.schemaVersion)?.(history)) throw Error('INVALID_HISTORY')
  for (const key of ['execution','revision','deployment','input']) {
    if (history[key] !== admission[key]) throw Error('ADMISSION_MISMATCH ' + key)
  }
  if (!isDeepStrictEqual(history.parent, admission.parent)) throw Error('ADMISSION_MISMATCH parent')
  if (history.parent) {
    const { execution, revision, step, itemPath, effect } = history.parent
    if (effect !== digest([execution, revision, step, itemPath]) || history.execution !== childExecution(effect)) throw Error('WRONG_CHILD')
  }
  if (Object.hasOwn(admission, 'headVersion') && admission.headVersion !== history.events.length)
    throw Error('HEAD_MISMATCH')
  // The plan and the deployment in force. A migration replaces one of them
  // or both, never the identity of the run.
  let current = { revision:history.revision, deployment:history.deployment }
  let migrated = false
  for (const { kind, from, to, deployment } of history.events) if (kind === 'migrated') {
    if (from !== current.revision || (to === from && deployment === current.deployment)) throw Error('WRONG_MIGRATION')
    current = { revision:to, deployment }
    migrated = true
  }
  if (!isDeepStrictEqual(admission.current, migrated ? current : undefined)) throw Error('ADMISSION_MISMATCH current')
  if (plan && digest(plan) !== current.revision) throw Error('WRONG_PLAN')
  const joins = new Map()
  // A failed member stops its join at a position. Members before it still
  // finish. In 1.1 the first recorded failure stops every position.
  const positional = !['1.0.0','1.1.0'].includes(plan?.schemaVersion)
  if (plan && plan.schemaVersion !== '1.0.0') {
    for (const node of plan.nodes) {
      if (node.map || node.parallel)
        joins.set(node.id, { policy:node.map?.join ?? node.join, stoppedAt:Infinity, pending:new Set() })
    }
  }
  function cancel(checkpoint) {
    const { execution, effect } = checkpoint.state
    checkpoint.state = transition(checkpoint.state, { execution, effect, kind:'cancel' }).state
    validateCheckpoint(checkpoint)
  }
  const occurrences = new Map()
  const deliveries = new Set()
  const effects = new Set()
  let cancelled = false
  let terminal = null
  for (const [index, event] of history.events.entries()) {
    if (event.sequence !== index + 1) throw Error('OUT_OF_ORDER')
    if (terminal) throw Error('AFTER_TERMINAL')
    // The workflow fold recomputes transitions. They settle no delivery, and
    // no edge is taken once cancellation stops the workflow. Nor is it migrated.
    if (event.kind === 'transition' || event.kind === 'migrated') {
      if (cancelled) throw Error('CANCELLED')
      continue
    }
    if (event.kind === 'cancelRequested') {
      if (cancelled) throw Error('DUPLICATE_CANCEL')
      cancelled = true
      for (const entry of occurrences.values()) cancel(entry.checkpoint)
      continue
    }
    if (!event.delivery) {
      if (cancelled !== (event.kind === 'cancelled')) throw Error('CANCEL_MISMATCH')
      for (const { checkpoint } of occurrences.values()) {
        if (!['completed','cancelled'].includes(checkpoint.state.phase)) throw Error('UNRESOLVED')
      }
      terminal = structuredClone(event)
      continue
    }

    const d = event.delivery
    const { execution, revision, step, itemPath, effect, delivery, attempt } = d
    if (execution !== history.execution || revision !== history.revision) throw Error('WRONG_RUN')
    const key = JSON.stringify([step, itemPath])
    const prior = occurrences.get(key)
    const checkpoint = prior?.checkpoint ?? {
      schemaVersion:'1.0.0', run:{ execution, revision },
      instance:{ step, itemPath: [...itemPath] }, state:begin(execution, effect)
    }
    const current = checkpoint.state
    const join = joins.get(step)
    let observation
    if (event.kind === 'claimed') {
      if (cancelled) throw Error('CANCELLED')
      if (join && itemPath[0] >= join.stoppedAt) throw Error('JOIN_STOPPED')
      if (current.phase !== 'pending' || deliveries.has(delivery) ||
          (!prior && effects.has(effect))) throw Error('DUPLICATE_CLAIM')
      if (effect !== current.effect || attempt !== current.attempt + 1) throw Error('WRONG_ATTEMPT')
      if (d.child && d.child !== childExecution(effect)) throw Error('WRONG_CHILD')
      deliveries.add(delivery)
      effects.add(effect)
      observation = { kind:'claim', execution, effect, delivery }
    } else {
      if (!prior || !isDeepStrictEqual(prior.event.delivery, d)) throw Error('WRONG_DELIVERY')
      if (current.phase === 'completed') throw Error('ALREADY_SETTLED')
      const base = { execution, effect, attempt, delivery }
      if (event.kind === 'uncertain') observation = { ...base, kind:'unknown' }
      else if (event.kind === 'fencedNotStarted') observation = { ...base, kind:event.kind }
      else observation = { ...base, kind:'confirmed', receipt:event.payload }
    }
    // Project the same S3 transitions, discarding every historical proposal.
    checkpoint.state = transition(current, observation).state
    if (checkpoint.state.version === current.version) throw Error('REDUNDANT_EVENT')
    validateCheckpoint(checkpoint)
    // The pinned policy and committed observations determine this local
    // cancellation in either order. Never cancel a sibling still in flight.
    if (join && !cancelled) {
      if (event.kind === 'claimed') join.pending.delete(checkpoint)
      if (event.kind === 'fencedNotStarted') {
        if (itemPath[0] >= join.stoppedAt) cancel(checkpoint)
        else join.pending.add(checkpoint)
      }
      if (event.kind === 'failed' && (join.policy === 'requireAll' || event.classification !== 'declared')) {
        join.stoppedAt = positional ? Math.min(join.stoppedAt, itemPath[0]) : 0
        for (const pending of join.pending) {
          if (pending.instance.itemPath[0] < join.stoppedAt) continue
          cancel(pending)
          join.pending.delete(pending)
        }
      }
    }
    occurrences.set(key, { checkpoint, event:structuredClone(event) })
  }
  const entries = [...occurrences.values()]
  return {
    version: history.events.length, cancelRequested: cancelled, terminal,
    occurrences: entries.map(entry => entry.event),
    checkpoints: entries.map(entry => entry.checkpoint)
  }
}

// Called before an atomic, version-guarded append. Only committed outcomes
// are deduplicated. New observations still have to pass the full fold.
export function appendReceipt(history, admission, receipt, plan) {
  const state = replayHistory(history, admission, plan)
  if (!['succeeded','failed'].includes(receipt.kind) || Object.hasOwn(receipt, 'sequence'))
    throw Error('INVALID_RECEIPT')
  const previous = state.occurrences.find(e => e.delivery.delivery === receipt.delivery?.delivery)
  if (previous && ['succeeded','failed'].includes(previous.kind)) {
    const { sequence, ...original } = previous
    if (!isDeepStrictEqual(original, receipt)) throw Error('CONFLICTING_RECEIPT')
    return { history:structuredClone(history), changed:false }
  }
  const next = structuredClone(history)
  next.events.push({ ...structuredClone(receipt), sequence:state.version + 1 })
  replayHistory(next, { ...admission, headVersion:state.version + 1 }, plan)
  return { history:next, changed:true }
}
