import { bindingTree, escape } from './bindings.mjs'
import { comparePointers, inOrder } from './canonical.mjs'
import { children, resolvePackage } from './offline-resources.mjs'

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
const own = (map, key) => map && Object.hasOwn(map, key) ? map[key] : undefined
// Keywords that say nothing about a value.
export const annotations = ['$id','$schema','$anchor','$comment','$defs','title','description','default','deprecated','examples','readOnly','writeOnly']
const notes = new Set([...annotations,'$ref'])
const simple = new Set([...annotations,'type'])
// The members of a list, or anything if nothing describes them.
const itemsOf = list => list?.prefixItems ? {} : list?.items ?? {}
const names = map => inOrder(Object.keys(map ?? {}))
// No key exists beyond the ones in `properties`.
const isClosed = schema => schema.additionalProperties === false && !schema.patternProperties
// Nothing but annotations stands next to a reference.
const alone = schema => Object.keys(schema).every(key => notes.has(key))
// A value of `oneOf` also matches `anyOf`, so both list what can occur.
const alternatives = schema => schema?.anyOf ?? schema?.oneOf

// A proof uses only a small structural subset. Unknown constraints stay dynamic.
export function checker(resources) {
  // Every resource and anchor of the lock. The reader has made each `$id` and
  // `$ref` absolute.
  const places = new Map()
  function index(node, base) {
    if (!node || typeof node !== 'object') return
    if ('$id' in node) places.set(base = node.$id, node)
    if ('$anchor' in node) places.set(base + '#' + node.$anchor, node)
    for (const child of children(node)) index(child, base)
  }
  let identities
  if (resources) {
    const pkg = resolvePackage(resources.lock, resources.sources)
    identities = pkg.identities
    for (const doc of pkg.documents.values()) index(doc)
  }
  // The schema one reference names. A pointer starts at its resource.
  function lookup(resource, fragment) {
    if (!fragment.startsWith('/')) return places.get(fragment ? resource + '#' + fragment : resource)
    let node = places.get(resource)
    for (const key of fragment.split('/').slice(1).map(unescape))
      node = node && typeof node === 'object' && Object.hasOwn(node, key) ? node[key] : undefined
    return node
  }

  // Follow references inside the locked resources to a schema without one. An
  // identity is a resource or an anchor. A pointer may follow a resource. A
  // chain that returns to itself names no schema.
  function follow(schema) {
    const seen = new Set()
    while (schema?.$ref !== undefined) {
      const ref = schema.$ref
      const [resource, fragment = ''] = ref.split('#')
      if (!identities?.has(fragment.startsWith('/') ? resource : ref)) return { target: {}, code: 'UNLOCKED_SCHEMA', ref }
      if (!alone(schema) || seen.has(ref)) return { target: {}, code: 'CHECK_SCHEMA' }
      seen.add(ref)
      const next = lookup(resource, fragment)
      if (typeof next !== 'boolean' && (!next || typeof next !== 'object' || Array.isArray(next)))
        return { target: {}, code: 'UNLOCKED_SCHEMA', ref }
      schema = next
    }
    return { target: schema }
  }
  // The schema itself, and what is wrong with the references that lead to it.
  function read(schema) {
    const { target, code, ref } = follow(schema)
    return [target, !code ? [] : code === 'UNLOCKED_SCHEMA' ?
      [{ status: incompatible, code, expected: [], found: [ref] }] : [{ status: runtime, code }]]
  }

  // A pair of schemas has one result wherever it is reached, so it is found
  // once. Pairs that lead to each other form a circle. Inside one of them the
  // others are not compared: they count as unknown, whichever is reached
  // first. `open` holds the pairs whose circle is not yet complete, in the
  // order they were reached, and `first` is the earliest of them a pair leads to.
  const results = new WeakMap()
  const open = []
  let reached = 0
  let current
  function once(a, b, run) {
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return run()
    if (!results.has(a)) results.set(a, new WeakMap())
    let pair = results.get(a).get(b)
    if (pair?.findings) return pair.findings
    if (!pair) {
      pair = { order: reached, first: reached++ }
      results.get(a).set(b, pair)
      open.push(pair)
      const outer = current
      current = pair
      pair.found = run()
      current = outer
      if (pair.first === pair.order) {
        for (const member of open.splice(open.indexOf(pair))) member.findings = member.found
        return pair.findings
      }
    }
    current.first = Math.min(current.first, pair.first)
    return unknown
  }
  // The findings of a comparison. One without a location belongs to the
  // place of the value. `fields` holds the source location of each field of
  // an object binding.
  function compare(a, b, fields) {
    const [from, notes] = read(a)
    const [to, others] = read(b)
    const out = merge(merge([], notes), others)
    // Rule 1: the same schema on both sides.
    if (from === to && from !== undefined) return out
    return merge(out, fields ? shapes(from, to, fields) : once(from, to, () => shapes(from, to)))
  }
  function shapes(a, b, fields) {
    const out = []
    if (alternatives(a)) return some(alternatives(a), option => compare(option, b, fields))
    if (b === true) return out
    const from = types(a), to = types(b)
    const range = simplified(a, b)
    if (range) b = range
    if (b === false || (from.length && to.length && !from.some(x => to.some(y => overlaps(x,y))))) {
      add(out, { status: incompatible, code: 'TYPE_MISMATCH', expected: to, found: from })
    } else if (a?.type === 'array' && b?.type === 'array' && a.items && b.items &&
        !a.prefixItems && Object.keys(b).every(k => simple.has(k) || k === 'items')) {
      // Empty arrays still overlap even when their possible item types do not.
      if (compare(a.items, b.items).length) add(out, { status: runtime, code: 'CHECK_ITEMS' })
    } else if (a?.type === 'object' && a.properties && b?.type === 'object' &&
        Object.keys(b).every(k => simple.has(k) || ['properties','required'].includes(k) ||
          (k === 'additionalProperties' && typeof b[k] === 'boolean'))) {
      // Three passes, each in canonical key order.
      const closed = isClosed(a)
      const present = names(a.properties)
      const allowed = names(b.properties)
      for (const key of inOrder(b.required ?? [])) {
        if (own(a.properties, key) === undefined) add(out, closed ?
          { status: incompatible, code: 'MISSING_PROPERTY', expected: [key], found: present } : { status: runtime, code: 'CHECK_PROPERTY' })
        else if (!a.required?.includes(key)) add(out, { status: runtime, code: 'OPTIONAL_PROPERTY' })
      }
      for (const key of allowed) {
        const given = own(a.properties, key)
        if (given !== undefined) {
          const field = fields?.get(key)
          for (const finding of compare(given, b.properties[key], field?.fields))
            add(out, { ...finding, location: finding.location ?? field?.at }, a.required?.includes(key) ? finding.status : runtime)
        } else if (!closed) add(out, { status: runtime, code: 'CHECK_PROPERTY' })
      }
      if (b.additionalProperties === false) {
        if (!closed) add(out, { status: runtime, code: 'CHECK_PROPERTY' })
        for (const key of present) if (own(b.properties, key) === undefined)
          add(out, { status: a.required?.includes(key) ? incompatible : runtime, code: 'EXTRA_PROPERTY', expected: allowed, found: [key] })
      }
    } else if (Object.keys(b).some(k => !simple.has(k)) ||
        (to.length && (!from.length || !from.every(x => to.some(y => fits(x,y)))))) {
      add(out, { status: runtime, code: 'CHECK_SCHEMA' })
    }
    return out
  }
  // Only one alternative occurs in a run. It is an error if none can fit.
  function some(options, run) {
    const found = options.map(run)
    const all = found.every(list => list.some(d => d.status === incompatible))
    return found.flat().reduce((out, finding) => add(out, finding, all ? finding.status : runtime), [])
  }

  function check(binding, source, target, location = '/binding') {
    const diagnostics = []
    const report = (status, at, code, expected, found) => add(diagnostics, { status, location: at, code, expected, found })
    function expand(schema, at) {
      const [target, notes] = read(schema)
      for (const note of notes) add(diagnostics, { ...note, location: at })
      return target
    }
    // The schema at one key, with whether it can be absent or can never exist.
    // `fields` names the keys that exist instead. Alternatives that lead back
    // to themselves say nothing about the key. `seen` holds what one lookup
    // has read, so a shared schema is read once.
    function descend(shape, part, at, seen = new Map()) {
      shape = expand(shape, at)
      if (alternatives(shape)) {
        if (seen.has(shape)) return seen.get(shape) ?? { schema: {}, unknown: true }
        seen.set(shape, undefined)
        const options = alternatives(shape).map(option => descend(option, part, at, seen))
        const present = options.filter(option => !option.never)
        const found = present.length ? { schema: union(present.map(option => option.schema)),
          optional: present.length < options.length || present.some(option => option.optional),
          unknown: present.some(option => option.unknown) } : { never: true, fields: options.flatMap(option => option.fields) }
        seen.set(shape, found)
        return found
      }
      const next = own(shape?.properties, part)
      const known = types(shape)
      if (next !== undefined && known.includes('object'))
        return { schema: next, optional: known.length > 1 || !shape.required?.includes(part) }
      // Only a list has other keys if the object is closed.
      if (known.length && !known.includes('array') && (isClosed(shape) || !known.includes('object')))
        return { never: true, fields: known.includes('object') ? names(shape.properties) : [] }
      return { schema: {}, unknown: true }
    }
    // The fields of an object binding or the captures of a projection, in
    // canonical key order whatever the document says.
    const sorted = fields => inOrder(fields.map(([key]) => key)).map(key => fields.find(([name]) => name === key))
    function infer(node, env, expected = true) {
      const { at, kind } = node
      if (kind === 'choose') {
        infer(node.when, env, { type: 'boolean' })
        const yes = infer(node.yes, env, expected)
        const no = infer(node.no, env, expected)
        return union([yes, no])
      }
      let shape
      if (kind === 'value') shape = literal(node.value)
      if (kind === 'from') {
        shape = env
        for (const [index, part] of node.parts.entries()) {
          const next = descend(shape, part, at)
          if (next.never) report(incompatible, at, 'MISSING_PATH',
            ['/' + node.parts.slice(0, index + 1).map(escape).join('/')], next.fields)
          else if (next.unknown) report(runtime, at, 'CHECK_PATH')
          else if (next.optional) report(runtime, at, 'OPTIONAL_PATH')
          shape = next.schema ?? {}
          // One finding is enough for a value that nothing describes.
          if (next.never || next.unknown) return {}
        }
      }
      if (kind === 'project') {
        const collection = expand(infer(node.source, env, { type: 'array' }), at)
        const captures = Object.fromEntries(sorted(node.fields).map(([k,v]) => [k, infer(v, env)]))
        const body = infer(node.body, record({ item: itemsOf(collection), index: { type: 'integer' }, capture: record(captures) }))
        shape = { type: 'array', items: body }
      }
      if (kind === 'array') {
        node.entries.forEach(child => infer(child, env))
        shape = { type: 'array' }
      }
      if (kind === 'object') shape = record(Object.fromEntries(sorted(node.fields).map(([k,v]) => [k, infer(v, env)])))
      for (const finding of compare(shape, expected, fieldsOf(node))) add(diagnostics, { ...finding, location: finding.location ?? at })
      return shape
    }
    const output = infer(bindingTree(binding, location), source, target)
    const status = diagnostics.some(d => d.status === incompatible) ? incompatible :
      diagnostics.length ? runtime : proven
    return { status, diagnostics: diagnostics.sort(byLocation), output }
  }

  // Every string a schema admits, or undefined if the set is not closed or
  // not known. Alternatives that lead back to themselves are not known.
  // `seen` holds what one question has read.
  check.members = function members(schema, seen = new Map()) {
    const { target, code } = follow(schema)
    if (code) return
    if (alternatives(target)) {
      if (!seen.has(target)) {
        seen.set(target, undefined)
        const found = alternatives(target).map(option => members(option, seen))
        if (found.every(Boolean)) seen.set(target, [...new Set(found.flat())])
      }
      return seen.get(target)
    }
    const list = target && Object.hasOwn(target,'const') ? [target.const] : target?.enum
    return Array.isArray(list) && list.every(value => typeof value === 'string') ? list : undefined
  }
  // The schema of the members of a list, after following references.
  check.items = schema => itemsOf(follow(schema).target)
  return check
}

const unknown = [{ status: runtime, code: 'CHECK_SCHEMA' }]
// A place has one finding for each code. `incompatible` wins over `runtime`.
// Findings of one status name together everything that is wrong there.
function add(list, finding, status = finding.status) {
  const { location, code, expected, found } = finding
  const known = list.find(d => d.location === location && d.code === code)
  const names = expected && { expected: inOrder(expected), found: inOrder(found) }
  if (!known) list.push({ status, location, code, ...names })
  else if (known.status === status ? names : status === incompatible) Object.assign(known, { status }, known.status !== status ? names :
    { expected: inOrder([...known.expected, ...expected]), found: inOrder([...known.found, ...found]) })
  return list
}
const merge = (list, findings) => findings.reduce((out, finding) => add(out, finding), list)
const fieldsOf = node => node.kind === 'object' ?
  new Map(node.fields.map(([key, child]) => [key, { at: child.at, fields: fieldsOf(child) }])) : undefined
// The schema of a value written in the document. Every part of it is known.
function literal(value) {
  if (Array.isArray(value)) return { type: 'array', ...(value.length && { items: union(value.map(literal)) }) }
  if (value && typeof value === 'object')
    return record(Object.fromEntries(Object.entries(value).map(([key, part]) => [key, literal(part)])))
  return { type: typeOf(value), const: value }
}
// Drop integer limits that every value of the source respects.
function simplified(a, b) {
  if (!b || typeof b !== 'object' || (b.minimum === undefined && b.maximum === undefined)) return
  const { minimum, maximum, ...rest } = b
  const [low, high] = Number.isInteger(a?.const) ? [a.const, a.const] : [a?.minimum, a?.maximum]
  if ((minimum === undefined || low >= minimum) && (maximum === undefined || high <= maximum)) return rest
}
// The order of every list of findings: by location in canonical key order,
// then by code and status.
export const byLocation = (a, b) =>
  comparePointers(a.location, b.location) || compare(a.code, b.code) || compare(a.status, b.status)
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
const unescape = key => key.replaceAll('~1', '/').replaceAll('~0', '~')
export const union = schemas => {
  const unique = [...new Map(schemas.map(schema => [JSON.stringify(schema), schema])).values()]
  return unique.length > 1 ? { anyOf: unique } : unique[0] ?? {}
}

export function record(properties) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false }
}
