import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual as equal } from 'node:util'
import { transition } from './recovery.mjs'
import { publicationTransition } from './recovery-boundaries.mjs'

const load = name => JSON.parse(readFileSync(new URL('../schemas/' + name + '/1.0.0.schema.json', import.meta.url)))
const ajv = new Ajv()
const schema = load('checkpoint')
const valid = ajv.compile(schema)
const observation = ajv.getSchema(schema.$id + '#/$defs/observation')
const delivery = ajv.compile(load('execution'))

export function validateCheckpoint(checkpoint) {
  if (!valid(checkpoint)) throw Error('INVALID_CHECKPOINT')
  const s = checkpoint.state
  if (s.execution !== checkpoint.run.execution) throw Error('WRONG_RUN')
  if (s.effect) {
    if (s.attempt !== s.deliveries.length || s.version < s.attempt ||
        (!s.attempt && !['pending','cancelled'].includes(s.phase)) ||
        (s.phase === 'completed') !== Boolean(s.receipt) ||
        (s.phase === 'cancelled' && !s.cancelRequested) ||
        (s.cancelRequested && ['pending','claimed'].includes(s.phase))) throw Error('INVALID_WRITE')
  } else {
    const matches = (approval, candidate) => approval.revision === candidate?.revision && approval.digest === candidate.digest
    if ((s.cancelled && s.candidate) || (s.approval && !matches(s.approval, s.candidate)) ||
        (s.candidate && (s.candidate.revision !== s.highWater || s.candidate.revision <= (s.published?.revision ?? 0))) ||
        (s.published && s.published.revision > s.highWater) ||
        (s.published?.approval && !matches(s.published.approval, s.published))) throw Error('INVALID_PUBLICATION')
  }
}

// Immutable artifact bytes are supplied separately by the trusted host.
export function resume(checkpoint, message, bytes) {
  validateCheckpoint(checkpoint)
  if (!observation(message)) throw Error('INVALID_OBSERVATION')
  const { run, instance, state } = checkpoint
  if (!equal(run,message.run) || !equal(instance,message.instance)) throw Error('WRONG_INSTANCE')
  if (message.expectedVersion !== state.version) throw Error('VERSION_CONFLICT')
  const event = message.event
  const next = state.effect ? transition(state, event) : publicationTransition(state, { ...event, bytes })
  const updated = structuredClone({ ...checkpoint, state: next.state })
  validateCheckpoint(updated)
  const effects = next.effects.map(effect => ({ schemaVersion: '1.0.0', ...instance, revision: run.revision, ...effect }))
  if (!effects.every(effect => delivery(effect))) throw Error('INVALID_DELIVERY')
  return structuredClone({ checkpoint: updated, effects })
}
