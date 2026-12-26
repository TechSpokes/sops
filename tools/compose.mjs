import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const schema = JSON.parse(readFileSync(new URL('../schemas/composition/1.0.0.schema.json', import.meta.url)))
const ajv = new Ajv().addSchema(schema)
const valid = ajv.getSchema(schema.$id)
const port = ajv.getSchema(schema.$id + '#/$defs/port')
const identity = ({ contract, operation }) => JSON.stringify([contract, operation])
const normalized = p => ({ ...p, permissions: [...p.permissions].sort() })

// Catalog authority comes from the caller, independently of adapter declarations.
export function compose(catalog, application) {
  const contracts = new Map()
  for (const spec of catalog) {
    if (!port(spec)) throw Error('INVALID_PORT')
    const key = identity(spec)
    if (contracts.has(key)) throw Error('DUPLICATE_PORT ' + key)
    contracts.set(key, normalized(spec))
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
    const expected = contracts.get(identity(provides))
    if (!expected) throw Error('UNKNOWN_PORT ' + name)
    if (!isDeepStrictEqual(expected, normalized(provides))) throw Error('INCOMPATIBLE_PORT ' + name)
    active.add(name)
    const slots = Object.hasOwn(bindings, name) ? bindings[name] : {}
    for (const slot of Object.keys(slots)) {
      if (!Object.hasOwn(requires, slot)) throw Error('UNKNOWN_SLOT ' + name + '.' + slot)
    }
    for (const [slot, target] of Object.entries(requires)) {
      if (!Object.hasOwn(slots, slot)) throw Error('MISSING_SLOT ' + name + '.' + slot)
      const provider = slots[slot]
      visit(provider)
      if (identity(components[provider].provides) !== identity(target)) {
        throw Error('WRONG_PORT ' + name + '.' + slot)
      }
    }
    active.delete(name)
    done.add(name)
  }
  visit(entry)
  for (const name of [...Object.keys(components), ...Object.keys(bindings)]) {
    if (!done.has(name)) throw Error('UNREACHABLE_COMPONENT ' + name)
  }
  return structuredClone(application)
}
