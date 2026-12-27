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
const types = schema => schema?.type ? [schema.type].flat() :
  schema && Object.hasOwn(schema,'const') ? [typeOf(schema.const)] :
  Array.isArray(schema?.enum) ? [...new Set(schema.enum.map(typeOf))] : []
const containers = new Set(['object','array'])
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

  function check(binding, source, target, location = '/binding') {
    const diagnostics = []
    let depth = 0
    // Run a nested comparison and take its diagnostics out of the main list.
    function inside(run) {
      const outer = diagnostics.splice(0)
      if (++depth > 64) report(runtime, location, 'CHECK_SCHEMA')
      else run()
      depth--
      const found = diagnostics.splice(0)
      diagnostics.push(...outer)
      return found
    }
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
    // `fields` holds the source location of each field of an object binding.
    function compare(a, b, at, fields) {
      if (a?.$ref && a.$ref === b?.$ref && identities?.has(a.$ref) && ajv.getSchema(a.$ref) &&
          Object.keys(a).length === 1 && Object.keys(b).length === 1) return
      a = expand(a, at)
      if (a?.anyOf) return some(a.anyOf, option => compare(option, b, at, fields))
      b = expand(b, at)
      if (b === true) return
      const from = types(a), to = types(b)
      if (b === false || (from.length && to.length && !from.some(x => to.some(y => overlaps(x,y))))) {
        report(incompatible, at, 'TYPE_MISMATCH')
      } else if (a?.type === 'array' && b?.type === 'array' && a.items && b.items &&
          !a.prefixItems && Object.keys(b).every(k => simple.has(k) || k === 'items')) {
        // Empty arrays still overlap even when their possible item types do not.
        if (inside(() => compare(a.items, b.items, at)).length) report(runtime, at, 'CHECK_ITEMS')
      } else if (a?.type === 'object' && a.properties && b?.type === 'object' &&
          Object.keys(b).every(k => simple.has(k) || ['properties','required'].includes(k) ||
            (k === 'additionalProperties' && typeof b[k] === 'boolean'))) {
        const closed = a.additionalProperties === false
        for (const key of b.required ?? []) {
          if (own(a.properties, key) === undefined) report(closed ? incompatible : runtime, at, 'MISSING_PROPERTY')
          else if (!a.required?.includes(key)) report(runtime, at, 'OPTIONAL_PROPERTY')
        }
        for (const [key, wanted] of Object.entries(b.properties ?? {})) {
          const given = own(a.properties, key)
          if (given !== undefined) {
            const optional = !a.required?.includes(key)
            const field = fields?.get(key)
            for (const { status, location, code } of inside(() => compare(given, wanted, field?.at ?? at, field?.fields)))
              report(optional ? runtime : status, location, code)
          } else if (!closed) report(runtime, at, 'CHECK_PROPERTY')
        }
        if (b.additionalProperties === false) {
          if (!closed) report(runtime, at, 'CHECK_PROPERTY')
          for (const key of Object.keys(a.properties)) if (own(b.properties, key) === undefined)
            report(a.required?.includes(key) ? incompatible : runtime, at, 'EXTRA_PROPERTY')
        }
      } else if (Object.keys(b).some(k => !simple.has(k)) ||
          (to.length && (!from.length || !from.every(x => to.some(y => fits(x,y)))))) {
        report(runtime, at, 'CHECK_SCHEMA')
      }
    }
    // Only one alternative occurs in a run. It is an error if none can fit.
    function some(options, run) {
      const found = options.map(option => inside(() => run(option)))
      const impossible = list => list.some(d => d.status === incompatible)
      const all = found.every(impossible)
      for (const list of found) for (const d of list) {
        const status = all ? d.status : runtime
        if (!diagnostics.some(e => e.location === d.location && e.code === d.code)) diagnostics.push({ ...d, status })
      }
    }
    // The schema at one key, with whether it can be absent or can never exist.
    function descend(shape, part, at) {
      shape = expand(shape, at)
      if (shape?.anyOf) {
        const options = shape.anyOf.map(option => descend(option, part, at))
        const present = options.filter(option => !option.never)
        return present.length ? { schema: union(present.map(option => option.schema)),
          optional: present.length < options.length || present.some(option => option.optional),
          unknown: present.some(option => option.unknown) } : { never: true }
      }
      const next = own(shape?.properties, part)
      if (shape?.type === 'object' && next !== undefined)
        return { schema: next, optional: !shape.required?.includes(part) }
      const known = types(shape)
      if (known.length && (shape.additionalProperties === false ? shape.type === 'object' && !shape.patternProperties :
        !known.some(type => containers.has(type)))) return { never: true }
      return { schema: {}, unknown: true }
    }
    function infer(node, env, expected = true) {
      const { at, kind } = node
      if (kind === 'choose') {
        infer(node.when, env, { type: 'boolean' })
        const yes = infer(node.yes, env, expected)
        const no = infer(node.no, env, expected)
        return union([yes, no])
      }
      let shape
      if (kind === 'value') shape = scalar(node.value) ? { type: typeOf(node.value), const: node.value } : { type: typeOf(node.value) }
      if (kind === 'from') {
        shape = env
        for (const part of node.parts) {
          const next = descend(shape, part, at)
          if (next.never) report(incompatible, at, 'MISSING_PATH')
          else if (next.unknown) report(runtime, at, 'CHECK_PATH')
          else if (next.optional) report(runtime, at, 'OPTIONAL_PATH')
          shape = next.schema ?? {}
          if (next.never || next.unknown) break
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
      compare(shape, expected, at, fieldsOf(node))
      return shape
    }
    const output = infer(bindingTree(binding, location), source, target)
    const status = diagnostics.some(d => d.status === incompatible) ? incompatible :
      diagnostics.length ? runtime : proven
    return { status, diagnostics, output }
  }

  // Every string a schema admits, or undefined if the set is not closed.
  check.members = function members(schema) {
    if (schema?.$ref && Object.keys(schema).length === 1 && identities?.has(schema.$ref))
      schema = ajv.getSchema(schema.$ref)?.schema
    const options = schema?.anyOf?.map(members)
    if (options) return options.every(Boolean) ? [...new Set(options.flat())] : undefined
    const list = schema && Object.hasOwn(schema,'const') ? [schema.const] : schema?.enum
    return Array.isArray(list) && list.every(value => typeof value === 'string') ? list : undefined
  }
  return check
}

const fieldsOf = node => node.kind === 'object' ?
  new Map(node.fields.map(([key, child]) => [key, { at: child.at, fields: fieldsOf(child) }])) : undefined
const scalar = value => value === null || typeof value !== 'object'
export const union = schemas => {
  const unique = [...new Map(schemas.map(schema => [JSON.stringify(schema), schema])).values()]
  return unique.length > 1 ? { anyOf: unique } : unique[0] ?? {}
}

export function record(properties) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false }
}
