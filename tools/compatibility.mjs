import Ajv from 'ajv/dist/2020.js'
import { bindingTree } from './bindings.mjs'
import { resolvePackage } from './offline-resources.mjs'

const proven = 'proven'
const runtime = 'runtime'
const incompatible = 'incompatible'
const typeOf = value => value === null ? 'null' : Array.isArray(value) ? 'array' :
  Number.isInteger(value) ? 'integer' : typeof value
const fits = (a,b) => a === b || (a === 'integer' && b === 'number')
const overlaps = (a,b) => fits(a,b) || fits(b,a)
const types = schema => [schema?.type].flat().filter(Boolean)
const own = (map, key) => map && Object.hasOwn(map, key) ? map[key] : undefined
const simple = new Set(['$id','$schema','title','description','type'])

// A proof uses only a small structural subset. Unknown constraints stay dynamic.
export function checker(resources) {
  const ajv = new Ajv({ strict: true, allowUnionTypes: true, ownProperties: true }).addKeyword('$anchor')
  let identities
  if (resources) {
    const pkg = resolvePackage(resources.lock, resources.sources)
    identities = pkg.identities
    for (const doc of pkg.documents.values()) ajv.addSchema(doc)
  }

  return function check(binding, source, target, location = '/binding') {
    const diagnostics = []
    function report(status, at, code) {
      if (status !== proven) diagnostics.push({ status, location: at, code })
    }
    function expand(schema, at) {
      if (!schema?.$ref) return schema
      if (!identities?.has(schema.$ref)) {
        report(incompatible, at, 'UNLOCKED_SCHEMA')
        return {}
      }
      if (Object.keys(schema).length !== 1) {
        report(runtime, at, 'CHECK_SCHEMA')
        return {}
      }
      const resolved = ajv.getSchema(schema.$ref)
      if (!resolved) report(incompatible, at, 'UNLOCKED_SCHEMA')
      return resolved?.schema ?? {}
    }
    function compare(a, b, at) {
      if (a?.$ref && a.$ref === b?.$ref && identities?.has(a.$ref) && ajv.getSchema(a.$ref) &&
          Object.keys(a).length === 1 && Object.keys(b).length === 1) return
      a = expand(a, at)
      b = expand(b, at)
      if (b === true) return
      const from = types(a), to = types(b)
      if (b === false || (from.length && to.length && !from.some(x => to.some(y => overlaps(x,y))))) {
        report(incompatible, at, 'TYPE_MISMATCH')
      } else if (a?.type === 'array' && b?.type === 'array' && a.items && b.items &&
          !a.prefixItems && Object.keys(b).every(k => simple.has(k) || k === 'items')) {
        // Empty arrays still overlap even when their possible item types do not.
        const left = types(a.items), right = types(b.items)
        if (!(left.length && right.length && left.every(x => right.some(y => fits(x,y))) &&
            Object.keys(b.items).every(k => simple.has(k)))) report(runtime, at, 'CHECK_ITEMS')
      } else if (Object.keys(b).some(k => !simple.has(k)) ||
          (to.length && (!from.length || !from.every(x => to.some(y => fits(x,y)))))) {
        report(runtime, at, 'CHECK_SCHEMA')
      }
    }
    function infer(node, env, expected = true) {
      const { at, kind } = node
      if (kind === 'choose') {
        infer(node.when, env, { type: 'boolean' })
        const yes = infer(node.yes, env, expected)
        const no = infer(node.no, env, expected)
        return { anyOf: [yes, no] }
      }
      let shape
      if (kind === 'value') shape = { type: typeOf(node.value) }
      if (kind === 'from') {
        shape = env
        for (const part of node.parts) {
          shape = expand(shape, at)
          const next = own(shape?.properties, part)
          if (shape?.type === 'object' && next !== undefined) {
            if (!shape.required?.includes(part)) report(runtime, at, 'OPTIONAL_PATH')
            shape = next
          } else {
            report(runtime, at, 'CHECK_PATH')
            shape = {}
            break
          }
        }
      }
      if (kind === 'project') {
        const collection = expand(infer(node.source, env, { type: 'array' }), at)
        const captures = Object.fromEntries(node.fields.map(([k,v]) => [k, infer(v, env)]))
        const item = collection?.prefixItems ? {} : collection?.items ?? {}
        const body = infer(node.body, record({ item, index: { type: 'integer' }, capture: record(captures) }))
        shape = { type: 'array', items: body }
      }
      if (kind === 'array') {
        node.entries.forEach(child => infer(child, env))
        shape = { type: 'array' }
      }
      if (kind === 'object') shape = record(Object.fromEntries(node.fields.map(([k,v]) => [k, infer(v, env)])))
      compare(shape, expected, at)
      return shape
    }
    const output = infer(bindingTree(binding, location), source, target)
    const status = diagnostics.some(d => d.status === incompatible) ? incompatible :
      diagnostics.length ? runtime : proven
    return { status, diagnostics, output }
  }
}

function record(properties) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false }
}
