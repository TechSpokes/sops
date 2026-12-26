import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const schema = JSON.parse(readFileSync(new URL('../schemas/history/1.0.0.schema.json', import.meta.url)))
const deliverySchema = JSON.parse(readFileSync(new URL('../schemas/execution/1.0.0.schema.json', import.meta.url)))
const valid = new Ajv({ ownProperties: true }).addSchema(deliverySchema).compile(schema)

// Fold committed observations only. An unresolved claim grants no dispatch rights.
export function replayHistory(history, admission) {
  if (!valid(history)) throw Error('INVALID_HISTORY')
  for (const key of ['execution','revision','deployment','input']) {
    if (history[key] !== admission[key]) throw Error('ADMISSION_MISMATCH ' + key)
  }
  const occurrences = new Map()
  const deliveries = new Set()
  const effects = new Set()
  for (const [index, event] of history.events.entries()) {
    if (event.sequence !== index + 1) throw Error('OUT_OF_ORDER')
    const d = event.delivery
    if (d.execution !== history.execution || d.revision !== history.revision) throw Error('WRONG_RUN')
    const key = JSON.stringify([d.step, d.itemPath])
    const prior = occurrences.get(key)
    if (event.kind === 'claimed') {
      if (prior || deliveries.has(d.delivery) || effects.has(d.effect)) throw Error('DUPLICATE_CLAIM')
      if (d.attempt !== 1) throw Error('UNSUPPORTED_RETRY')
      deliveries.add(d.delivery)
      effects.add(d.effect)
    } else {
      if (!prior || !isDeepStrictEqual(prior.delivery, d)) throw Error('WRONG_DELIVERY')
      if (prior.kind !== 'claimed' && prior.kind !== 'uncertain') throw Error('ALREADY_SETTLED')
      if (event.kind === 'uncertain' && prior.kind !== 'claimed') throw Error('ALREADY_UNCERTAIN')
    }
    occurrences.set(key, structuredClone(event))
  }
  return { version: history.events.length, occurrences: [...occurrences.values()] }
}
