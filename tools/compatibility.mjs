import { bindingTree, escape } from './bindings.mjs'
import { comparePointers, inOrder } from './canonical.mjs'
import { circles } from './circles.mjs'
import { deepest, schemaGraph } from './locked-schemas.mjs'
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
  let identities
  let graph
  if (resources) {
    const pkg = resolvePackage(resources.lock, resources.sources)
    identities = pkg.identities
    graph = schemaGraph(pkg.documents)
  }

  // Follow references inside the locked resources to a schema without one. An
  // identity is a resource or an anchor. A pointer may follow a resource. A
  // chain that returns to itself names no schema. Nothing is known of a
  // schema that cannot be read, so all of them are the one schema `anything`.
  function follow(schema) {
    const seen = new Set()
    while (schema?.$ref !== undefined) {
      const ref = schema.$ref
      const [resource, fragment = ''] = ref.split('#')
      if (!identities?.has(fragment.startsWith('/') ? resource : ref)) return { target: anything, code: 'UNLOCKED_SCHEMA', ref }
      if (!alone(schema) || seen.has(ref)) return { target: anything, code: 'CHECK_SCHEMA' }
      seen.add(ref)
      const next = graph.lookup(ref)
      if (typeof next !== 'boolean' && (!next || typeof next !== 'object' || Array.isArray(next)))
        return { target: anything, code: 'UNLOCKED_SCHEMA', ref }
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
  // The place of a schema: what a reference that stands alone names, or the
  // schema itself. Two schemas are the same only if this is the same.
  function place(schema) {
    if (schema?.$ref === undefined || !alone(schema)) return schema
    const { target, code } = follow(schema)
    return code ? schema : target
  }
  // A schema that takes too many steps in a row at one value, or never ends
  // there, is not read. It counts as unknown.
  const tooLong = schema => graph !== undefined && (unions.has(schema) ? schema.anyOf.some(tooLong) : graph.row(schema) > deepest)

  // A pair of schemas has one result wherever it is reached, so it is found
  // once and kept. Booleans are schemas too.
  const pairs = new WeakMap()
  const atoms = new Map()
  const key = schema => schema !== null && typeof schema === 'object' ? schema : atoms.get(schema) ?? atoms.set(schema, {}).get(schema)
  function pairOf(a, b) {
    if (!pairs.has(key(a))) pairs.set(key(a), new WeakMap())
    const row = pairs.get(key(a))
    if (!row.has(key(b))) row.set(key(b), { a, b })
    return row.get(key(b))
  }
  // What a comparison gets for a pair inside it. Outside of `settle` that is
  // the result of the pair, found first if needed.
  let result = pair => {
    if (!pair.findings) settle(pair)
    return pair.findings
  }
  function during(answer, run) {
    const outer = result
    result = answer
    try {
      return run()
    } finally {
      result = outer
    }
  }
  // Find the result of a pair and of every pair it leads to. A first reading
  // of each pair lists the pairs inside it. Pairs that lead to each other
  // form a circle, and inside a pair of a circle every pair of that circle
  // counts as unknown, itself included. A circle is compared after all that
  // it leads to, so the work is one reading and one comparison for each pair.
  // Nothing is kept of a pair until its circle is complete.
  function settle(root) {
    const inside = pair => {
      const found = []
      if (!pair.findings) during(child => (found.push(child), []), () => shapes(pair.a, pair.b))
      return found
    }
    for (const circle of circles([root], inside)) {
      const members = new Set(circle)
      const found = circle.map(pair => pair.findings ??
        during(child => members.has(child) ? unknown : child.findings, () => shapes(pair.a, pair.b)))
      circle.forEach((pair, i) => { pair.findings = found[i] })
    }
  }
  // The findings of a comparison. One without a location belongs to the
  // place of the value. `site` tells where the parts of a value that the
  // binding builds stand in the document, see `siteOf`. Each branch of a
  // `choose` is compared alone, at its own place.
  function compare(a, b, site) {
    if (site?.branches) return site.branches.reduce((out, branch) =>
      merge(out, compare(branch.shape, b, branch).map(finding => at(finding, branch))), [])
    const [from, notes] = read(a)
    const [to, others] = read(b)
    const out = merge(merge([], notes), others)
    // Rule 1: the same schema on both sides.
    if (from === to && from !== undefined) return out
    return merge(out, site?.fields || site?.entries ? shapes(from, to, site) : result(pairOf(from, to)))
  }
  const at = (finding, site) => ({ ...finding, location: finding.location ?? site.at })
  // A finding of the value at one key. In an object binding it gets the place
  // of that field in the document. In a value that is read whole it gets its
  // path inside the value, and a finding about the value at the key belongs
  // to this field of this pair from now on.
  const placed = (finding, key, field) => field ? at(finding, field) :
    finding.origin ? { ...finding, path: '/' + escape(key) + finding.path } : owned({ ...finding, path: '/' + escape(key) })
  // The target of the entries of a list: rule 3 without a source.
  const listed = b => b?.type === 'array' && b.items !== undefined && Object.keys(b).every(k => simple.has(k) || k === 'items')
  function shapes(a, b, site) {
    const out = []
    const fields = site?.fields
    if (alternatives(a)) return some(alternatives(a), option => compare(option, b, site))
    if (b === true) return out
    // A list in a binding has the entries that are written. Each one is
    // compared with the items of the target, at its own place.
    if (site?.entries && listed(b)) {
      for (const entry of site.entries) for (const finding of compare(entry.shape, b.items, entry)) put(out, at(finding, entry))
      return out
    }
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
      const closed = isClosed(a)
      const present = names(a.properties)
      const allowed = names(b.properties)
      for (const key of b.required ?? []) {
        if (own(a.properties, key) === undefined) add(out, closed ?
          { status: incompatible, code: 'MISSING_PROPERTY', expected: [key], found: present } : { status: runtime, code: 'CHECK_PROPERTY' })
        else if (!a.required?.includes(key)) add(out, { status: runtime, code: 'OPTIONAL_PROPERTY' })
      }
      for (const key of Object.keys(b.properties ?? {})) {
        const given = own(a.properties, key)
        if (given !== undefined) {
          const field = fields?.get(key)
          for (const finding of compare(given, b.properties[key], field))
            put(out, placed(finding, key, field), a.required?.includes(key) ? finding.status : runtime)
        } else if (!closed) add(out, { status: runtime, code: 'CHECK_PROPERTY' })
      }
      if (b.additionalProperties === false) {
        if (!closed) add(out, { status: runtime, code: 'CHECK_PROPERTY' })
        for (const key of Object.keys(a.properties)) if (own(b.properties, key) === undefined)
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
    return found.flat().reduce((out, finding) => put(out, finding, all ? finding.status : runtime), [])
  }

  // `frozen` keeps the list of a 1.0 or 1.1 workflow as it was: a `choose`
  // inside an object and the entries of a list are not compared one by one.
  function check(binding, source, target, location = '/binding', frozen = false) {
    const found = []
    // Where the parts of a value that the binding builds stand in the
    // document, each with the schema found for it: the fields of an object,
    // the entries of a list and the branches of a `choose`.
    const shapeOf = new Map()
    const siteOf = node => ({ at: node.at, shape: shapeOf.get(node),
      ...(node.kind === 'object' && { fields: new Map(node.fields.map(([key, child]) => [key, siteOf(child)])) }),
      ...(!frozen && node.kind === 'array' && { entries: node.entries.map(siteOf) }),
      ...(!frozen && node.kind === 'choose' && { branches: [node.yes, node.no].map(siteOf) }) })
    const report = (status, at, code, expected, names) => add(found, { status, location: at, code, expected, found: names })
    function expand(schema, at) {
      const [target, notes] = read(schema)
      for (const note of notes) add(found, { ...note, location: at })
      return target
    }
    // The schema at one key, with whether it can be absent or can never exist.
    // `fields` names the keys that exist instead. Alternatives that lead back
    // to themselves say nothing about the key. `seen` holds what one lookup
    // has read, so a shared schema is read once.
    function descend(shape, part, at, seen = new Map()) {
      if (tooLong(shape)) return { schema: {}, unknown: true }
      shape = expand(shape, at)
      if (alternatives(shape)) {
        if (!seen.has(shape)) {
          const options = alternatives(shape).map(option => descend(option, part, at, seen))
          const present = options.filter(option => !option.never)
          seen.set(shape, present.length ? { schema: union(present.map(option => option.schema), place),
            optional: present.length < options.length || present.some(option => option.optional),
            unknown: present.some(option => option.unknown) } : { never: true, fields: options.flatMap(option => option.fields) })
        }
        return seen.get(shape)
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
    function infer(node, env, expected = true) {
      const shape = inferred(node, env, expected)
      shapeOf.set(node, shape)
      return shape
    }
    function inferred(node, env, expected) {
      const { at, kind } = node
      if (kind === 'choose') {
        infer(node.when, env, { type: 'boolean' })
        const yes = infer(node.yes, env, expected)
        const no = infer(node.no, env, expected)
        return union([yes, no], place)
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
        const captures = Object.fromEntries(node.fields.map(([k,v]) => [k, infer(v, env)]))
        const body = infer(node.body, record({ item: itemsOf(collection), index: { type: 'integer' }, capture: record(captures) }))
        shape = { type: 'array', items: body }
      }
      if (kind === 'array') {
        node.entries.forEach(child => infer(child, env))
        shape = { type: 'array' }
      }
      if (kind === 'object') shape = record(Object.fromEntries(node.fields.map(([k,v]) => [k, infer(v, env)])))
      for (const finding of compare(shape, expected, siteOf(node))) put(found, { ...finding, location: finding.location ?? at })
      return shape
    }
    const output = infer(bindingTree(binding, location), source, target)
    const findings = listing(found)
    const status = findings.some(d => d.status === incompatible) ? incompatible : findings.length ? runtime : proven
    // `diagnostics` is the form of 1.0 and 1.1: one entry for each place and
    // code, in the order the binding is read. `findings` is the list of
    // docs/checking.md.
    return { status, diagnostics: findings.reduce((out, { status, location, code }) => add(out, { status, location, code }), []),
      findings: findings.sort(byLocation), output }
  }

  // Every string a schema admits, or undefined if the set is not closed or
  // not known. Alternatives that lead back to themselves are not known.
  // `seen` holds what one question has read.
  check.members = function members(schema, seen = new Map()) {
    if (tooLong(schema)) return
    const { target, code } = follow(schema)
    if (code) return
    if (alternatives(target)) {
      if (!seen.has(target)) {
        const found = alternatives(target).map(option => members(option, seen))
        seen.set(target, found.every(Boolean) ? [...new Set(found.flat())] : undefined)
      }
      return seen.get(target)
    }
    const list = target && Object.hasOwn(target,'const') ? [target.const] : target?.enum
    return Array.isArray(list) && list.every(value => typeof value === 'string') ? list : undefined
  }
  // The schema of the members of a list, after following references.
  check.items = schema => itemsOf(follow(union([follow(schema).target], place)).target)
  return check
}

const anything = {}
const unknown = [{ status: runtime, code: 'CHECK_SCHEMA' }]
// A place has one finding for each code. `incompatible` wins over `runtime`.
// Findings of one status name together everything that is wrong there.
function add(list, finding, status = finding.status) {
  const { location, path, code, expected, found } = finding
  const known = list.find(d => !d.origin && d.location === location && d.path === path && d.code === code)
  const names = expected && { expected: inOrder(expected), found: inOrder(found) }
  if (!known) list.push({ status, location, ...(path && { path }), code, ...names })
  else if (known.status === status ? names : status === incompatible) Object.assign(known, { status }, known.status !== status ? names :
    { expected: inOrder([...known.expected, ...expected]), found: inOrder([...known.found, ...found]) })
  return list
}
// A finding inside a value that is read whole belongs to a field of a pair of
// schemas, its `origin`. The value can hold that pair at many places, so a
// list keeps one finding of each status for it: the first place in canonical
// order.
const owned = finding => Object.assign(finding, { origin: finding })
function put(list, finding, status = finding.status) {
  if (!finding.origin) return add(list, finding, status)
  const known = list.find(d => d.origin === finding.origin && d.status === status && d.location === finding.location)
  if (!known) list.push({ ...finding, status })
  else if (comparePointers(finding.path, known.path) < 0) known.path = finding.path
  return list
}
const merge = (list, findings) => findings.reduce((out, finding) => put(out, finding), list)
// The findings of one binding. A field of a pair keeps its strongest status
// alone. Then each place has one finding for each code.
function listing(found) {
  const strongest = found.filter(d => !d.origin || d.status === incompatible ||
    !found.some(e => e.origin === d.origin && e.location === d.location && e.status === incompatible))
  return strongest.reduce((out, { origin, ...finding }) => add(out, finding), [])
}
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
// The order of a list of findings: by location in canonical key order, then
// by the path inside the value, then by code and status.
export const byLocation = (a, b) => comparePointers(a.location, b.location) ||
  comparePointers(a.path ?? '', b.path ?? '') || compare(a.code, b.code) || compare(a.status, b.status)
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
// One schema for several alternatives. Alternatives are one only if they
// are the same schema: the same place, never equal text. Without a lock a
// reference that stands alone is the place it names. A union of unions
// lists the alternatives of each.
const unions = new WeakSet()
const named = schema => schema !== null && typeof schema === 'object' && typeof schema.$ref === 'string' && alone(schema) ?
  schema.$ref : schema
export function union(schemas, place = named) {
  const members = new Map()
  for (const schema of schemas.flatMap(schema => unions.has(schema) ? schema.anyOf : [schema]))
    if (!members.has(place(schema))) members.set(place(schema), schema)
  if (members.size < 2) return members.size ? [...members.values()][0] : {}
  const all = { anyOf: [...members.values()] }
  unions.add(all)
  return all
}

export function record(properties) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false }
}
