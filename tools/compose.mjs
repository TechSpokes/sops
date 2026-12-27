import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { resolvePackage } from './offline-resources.mjs'

const ajv = new Ajv({ ownProperties: true })
const formats = new Map(['1.0.0', '1.1.0'].map(version => {
  const schema = JSON.parse(readFileSync(new URL('../schemas/composition/' + version + '.schema.json', import.meta.url)))
  ajv.addSchema(schema)
  return [version, { valid: ajv.getSchema(schema.$id), port: ajv.getSchema(schema.$id + '#/$defs/port') }]
}))
const identity = ({ contract, operation }) => JSON.stringify([contract, operation])
const normalized = p => ({ ...p, permissions: [...p.permissions].sort() })

// Catalog authority comes from the caller, independently of adapter declarations.
export function compose(catalog, application, resources) {
  if (!resources) throw Error('MISSING_LOCK')
  const { valid, port } = formats.get(application?.schemaVersion) ?? formats.get('1.0.0')
  const { documents, identities } = resolvePackage(resources.lock, resources.sources)
  const payloads = new Ajv({ strict: true, allowUnionTypes: true, ownProperties: true }).addKeyword('$anchor')
  for (const doc of documents.values()) payloads.addSchema(doc)
  const contracts = new Map()
  const validators = new Map()
  for (const spec of catalog) {
    if (!port(spec)) throw Error('INVALID_PORT')
    const key = identity(spec)
    if (contracts.has(key)) throw Error('DUPLICATE_PORT ' + key)
    for (const { $ref } of [spec.input, spec.output, ...Object.values(spec.errors)]) {
      if (validators.has($ref)) continue
      if (!identities.has($ref)) throw Error('UNLOCKED_PAYLOAD ' + $ref)
      const validate = payloads.getSchema($ref)
      if (!validate) throw Error('INVALID_PAYLOAD ' + $ref)
      validators.set($ref, validate)
    }
    contracts.set(key, structuredClone(normalized(spec)))
  }
  if (!valid(application)) throw Error('INVALID_COMPOSITION ' + valid.errors[0].instancePath)
  const { entry, components, bindings } = application
  const active = new Set()
  const done = new Set()
  function visit(name) {
    if (!Object.hasOwn(components, name)) throw Error('MISSING_COMPONENT ' + name)
    if (active.has(name)) throw Error('CYCLE ' + name)
    if (done.has(name)) return
    const { provides, requires } = components[name]
    const seen = new Set()
    for (const operation of provides) {
      const key = identity(operation)
      if (seen.has(key)) throw Error('DUPLICATE_PROVISION ' + name)
      seen.add(key)
      const expected = contracts.get(key)
      if (!expected) throw Error('UNKNOWN_PORT ' + name)
      if (!isDeepStrictEqual(expected, normalized(operation))) throw Error('INCOMPATIBLE_PORT ' + name)
    }
    active.add(name)
    const slots = Object.hasOwn(bindings, name) ? bindings[name] : {}
    for (const slot of Object.keys(slots)) {
      if (!Object.hasOwn(requires, slot)) throw Error('UNKNOWN_SLOT ' + name + '.' + slot)
    }
    for (const [slot, target] of Object.entries(requires)) {
      if (!Object.hasOwn(slots, slot)) throw Error('MISSING_SLOT ' + name + '.' + slot)
      const provider = slots[slot]
      visit(provider)
      const offers = wanted => components[provider].provides.some(op => identity(op) === identity(wanted))
      if (!offers(target)) throw Error('WRONG_PORT ' + name + '.' + slot)
      // The provider of a write also answers for its status. A workflow does
      // not, because its run can be looked up.
      const { contract, reconcile } = contracts.get(identity(target))
      if (reconcile && components[provider].kind !== 'workflow' && !offers({ contract, operation: reconcile })) throw Error('MISSING_RECONCILE ' + name + '.' + slot)
    }
    active.delete(name)
    done.add(name)
  }
  visit(entry)
  for (const name of [...Object.keys(components), ...Object.keys(bindings)]) {
    if (!done.has(name)) throw Error('UNREACHABLE_COMPONENT ' + name)
  }
  const snapshot = structuredClone(application)
  function bind(component, slot) {
    const owner = snapshot.components[component]
    if (!Object.hasOwn(snapshot.components, component) || !Object.hasOwn(owner.requires, slot)) {
      throw Error('UNKNOWN_SLOT')
    }
    const spec = contracts.get(identity(owner.requires[slot]))
    return {
      provider: snapshot.bindings[component][slot],
      spec: structuredClone(spec),
      acceptsInput: value => validators.get(spec.input.$ref)(value),
      acceptsOutput: value => validators.get(spec.output.$ref)(value),
      acceptsError: (name, value) => Object.hasOwn(spec.errors, name) && validators.get(spec.errors[name].$ref)(value)
    }
  }
  return { application: structuredClone(snapshot), bind }
}
