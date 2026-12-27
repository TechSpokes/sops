import { createHash } from 'node:crypto'
import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const schema = path => JSON.parse(readFileSync(new URL('../schemas/' + path + '.schema.json', import.meta.url)))
const ajv = new Ajv({ ownProperties: true }).addSchema(schema('composition/1.0.0')).addSchema(schema('composition/1.1.0'))
const formats = new Map(['1.0.0', '1.1.0'].map(version => [version, ajv.compile(schema('provider-bindings/' + version))]))

const calls = plan => plan.nodes.flatMap(n => n.parallel ? Object.values(n.parallel) : [n])

// The trusted S2 compiler already selected each operation from the locked catalog.
export function resolveBindings({ plan }, document, authorize) {
  if (!formats.get(document?.schemaVersion)?.(document)) throw Error('INVALID_BINDINGS')
  const expected = new Map()
  const pure = new Set()
  for (const { slot, operation } of calls(plan)) {
    if (!slot) continue
    if (operation.effects === 'pure') {
      pure.add(slot)
      continue
    }
    if (expected.has(slot) && !isDeepStrictEqual(expected.get(slot), operation)) throw Error('CONFLICTING_SLOT')
    expected.set(slot, operation)
  }
  const resolved = new Map()
  for (const binding of structuredClone(document.bindings)) {
    const { slot, operation } = binding
    if (pure.has(slot)) throw Error('PURE_OPERATION ' + slot)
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
// `workflows` maps the plan revision of each packaged workflow to its plan.
export function admitProviders(bundle, document, { registry, assets, workflows, authorize }) {
  const choices = resolveBindings(bundle, document, binding => {
    const { slot, adapter, implementation, configuration, operation, workflow, resources = [] } = binding
    if (workflow) {
      const child = workflows?.get(workflow)
      if (!child) throw Error('UNKNOWN_WORKFLOW ' + slot)
      if (!isDeepStrictEqual(child.provides, operation)) throw Error('PROVIDER_MISMATCH')
      return authorize?.(binding)
    }
    const provider = registry.get(adapter)?.get(implementation)
    if (!provider) throw Error('UNKNOWN_IMPLEMENTATION')
    verified(provider.bytes, implementation)
    // The provider of a write also answers for its status.
    const { reconcile } = calls(bundle.plan).find(call => call.slot === slot)
    for (const wanted of reconcile ? [operation, reconcile] : [operation]) {
      const matches = provider.operations.filter(op =>
        op.contract === wanted.contract && op.operation === wanted.operation)
      if (matches.length !== 1 || !isDeepStrictEqual(matches[0], wanted)) throw Error('PROVIDER_MISMATCH')
    }
    const config = verified(assets.get(configuration), configuration)
    const inputs = new Map(resources.map(pin => [pin, verified(assets.get(pin), pin)]))
    if (provider.accepts(config, inputs) !== true) throw Error('INVALID_CONFIGURATION')
    return authorize?.(binding)
  })
  return choices
}
