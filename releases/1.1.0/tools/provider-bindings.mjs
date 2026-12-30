import { createHash } from 'node:crypto'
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
  for (const { slot, operation } of plan.nodes.flatMap(n => n.parallel ? Object.values(n.parallel) : [n])) {
    if (!slot) continue
    if (expected.has(slot) && !isDeepStrictEqual(expected.get(slot), operation)) throw Error('CONFLICTING_SLOT')
    expected.set(slot, operation)
  }
  const resolved = new Map()
  for (const binding of structuredClone(document.bindings)) {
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

function verified(bytes, pin) {
  if (!(bytes instanceof Uint8Array)) throw Error('MISSING_ARTIFACT')
  const copy = Uint8Array.from(bytes)
  if ('sha256-' + createHash('sha256').update(copy).digest('hex') !== pin) throw Error('ARTIFACT_DRIFT')
  return copy
}

// A trusted registry is independent of the application. No code is loaded.
export function admitProviders(bundle, document, { registry, assets, authorize }) {
  const choices = resolveBindings(bundle, document, binding => {
    const { adapter, implementation, configuration, operation, resources = [] } = binding
    const provider = registry.get(adapter)?.get(implementation)
    if (!provider) throw Error('UNKNOWN_IMPLEMENTATION')
    verified(provider.bytes, implementation)
    const matches = provider.operations.filter(op =>
      op.contract === operation.contract && op.operation === operation.operation)
    if (matches.length !== 1 || !isDeepStrictEqual(matches[0], operation)) throw Error('PROVIDER_MISMATCH')
    const config = verified(assets.get(configuration), configuration)
    const inputs = new Map(resources.map(pin => [pin, verified(assets.get(pin), pin)]))
    if (provider.accepts(config, inputs) !== true) throw Error('INVALID_CONFIGURATION')
    return authorize?.(binding)
  })
  return choices
}
