import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const schema = JSON.parse(readFileSync(new URL('../schemas/provider-bindings/1.0.0.schema.json', import.meta.url)))
const composition = JSON.parse(readFileSync(new URL('../schemas/composition/1.0.0.schema.json', import.meta.url)))
const valid = new Ajv({ ownProperties: true }).addSchema(composition).compile(schema)

// The trusted S2 compiler already selected each operation from the locked catalog.
export function resolveBindings({ plan }, document, authorize) {
  if (!valid(document)) throw Error('INVALID_BINDINGS')
  const expected = new Map()
  for (const { slot, operation } of plan.nodes) {
    if (!slot) continue
    if (expected.has(slot) && !isDeepStrictEqual(expected.get(slot), operation)) throw Error('CONFLICTING_SLOT')
    expected.set(slot, operation)
  }
  const resolved = new Map()
  for (const binding of document.bindings) {
    const { slot, operation } = binding
    if (resolved.has(slot)) throw Error('DUPLICATE_SLOT ' + slot)
    if (!isDeepStrictEqual(expected.get(slot), operation)) throw Error('OPERATION_MISMATCH ' + slot)
    resolved.set(slot, structuredClone(binding))
  }
  if (resolved.size !== expected.size) throw Error('MISSING_SLOT')
  for (const binding of resolved.values()) {
    if (authorize?.(structuredClone(binding)) !== true) throw Error('DENIED ' + binding.slot)
  }
  return resolved
}
