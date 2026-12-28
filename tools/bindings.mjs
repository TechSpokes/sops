import { readFileSync } from 'node:fs'
import Ajv from 'ajv/dist/2020.js'
import { size } from './size.mjs'

const grammar = JSON.parse(readFileSync(new URL('../schemas/binding/1.0.0.schema.json', import.meta.url)))
const valid = new Ajv({ ownProperties: true }).compile(grammar)
export const escape = key => key.replaceAll('~', '~0').replaceAll('/', '~1')

function problem(code, location) {
  throw Object.assign(new Error(code + ' ' + location), { code, location })
}

function tokens(pointer, location) {
  if (typeof pointer !== 'string' || (pointer !== '' && !pointer.startsWith('/')) ||
      /~(?![01])/.test(pointer)) problem('INVALID_POINTER', location)
  return pointer.split('/').slice(1).map(t => t.replaceAll('~1', '/').replaceAll('~0', '~'))
}

// With `lost`, a read through something without a value has no value and
// is not reported again. `copy` takes what was found.
function read(pointer, context, path, fail = problem, lost = false, copy = structuredClone) {
  let current = context
  for (const token of tokens(pointer, path)) {
    if (lost && current === undefined) return
    if (current === null || typeof current !== 'object' ||
        (Array.isArray(current) && !/^(0|[1-9][0-9]*)$/.test(token)) ||
        !Object.hasOwn(current, token)) return fail('MISSING_VALUE', path)
    current = current[token]
  }
  return copy(current)
}

// Both evaluation and graph inspection use the same validated tree.
export function bindingTree(binding, location = '/binding') {
  // Bound recursive validator work before handing it a deeply nested document.
  const pending = [[binding, 0]]
  while (pending.length) {
    const [value, depth] = pending.pop()
    if (depth > 128) problem('BINDING_DEPTH', location)
    if (value && typeof value === 'object') {
      for (const child of Object.values(value)) pending.push([child, depth + 1])
    }
  }
  if (!valid(binding)) {
    const error = valid.errors[0]
    problem(error.keyword === 'pattern' ? 'INVALID_POINTER' : 'INVALID_BINDING', location + error.instancePath)
  }
  function build(node, path, captures) {
    const [kind, value] = Object.entries(node)[0]
    const at = path + '/' + kind
    const child = (v, k) => build(v, at + '/' + k, captures)
    if (kind === 'from') {
      const parts = tokens(value, at)
      if (captures && !(parts[0] === 'item' || parts[0] === 'index' ||
          (parts[0] === 'capture' && captures.has(parts[1])))) problem('OUT_OF_SCOPE', at)
      return { kind, at, value, parts }
    }
    if (kind === 'value') return { kind, at, value }
    if (kind === 'array') return { kind, at, entries: value.map(child) }
    if (kind === 'project') {
      const fields = Object.entries(value.capture ?? {})
      return { kind, at, source: child(value.source, 'source'),
        fields: fields.map(([k,v]) => [k, child(v, 'capture/' + escape(k))]),
        body: build(value.body, at + '/body', new Set(fields.map(([k]) => k))) }
    }
    if (kind === 'choose') return { kind, at, when: child(value.when, 'when'),
      yes: child(value.then, 'then'), no: child(value.else, 'else') }
    return { kind, at, fields: Object.entries(value).map(([k,v]) => [k, child(v, escape(k))]) }
  }
  return build(binding, location)
}

// Reports each value read from the caller's own scope. Reads inside a project
// body follow from the reported source and captures. The first wrong field
// ends the evaluation. With a list in `wrong` the binding is read to its end
// instead: each wrong field is listed once with its location and code, and
// it has no value. A value with a wrong field in it has no value either,
// and a read of it or below it is not a further wrong field. Nothing is
// read below a condition or a source without a value.
// With `bound`, no value that the binding gives has more bytes than that:
// its result, a condition, a source and a capture. The bytes of each are
// added up while it is built. A list or an object counts its brackets, its
// commas and its keys when it begins, a part counts when it has a value,
// and a wrong field counts nothing. Once the sum passes the bound, the
// value is left at once. It is a wrong field with VALUE_SIZE at its first
// key, and no other finding and no read from inside it is kept. The reads
// are then reported when the binding has been read to its end.
export function readBinding(binding, context, location = '/binding', onRead = () => {}, wrong, bound) {
  function fail(code, location) {
    if (!wrong) problem(code, location)
    if (!wrong.some(field => field.location === location && field.code === code)) wrong.push({ location, code })
  }
  const whole = value => wrong && Object.values(value).includes(undefined) ? undefined : value
  // The bytes that are left for the value in hand, what is thrown to leave
  // it, and the reads so far.
  let room = Infinity
  const beyond = Symbol('beyond')
  const kept = []
  function spend(bytes) {
    if ((room -= bytes) < 0) throw beyond
  }
  function brackets(count, keys = []) {
    if (bound === undefined) return
    spend(2 + Math.max(0, count - 1))
    for (const key of keys) spend(size(key) + 1)
  }
  function taken(part) {
    if (bound === undefined) return structuredClone(part)
    if (part !== undefined) spend(size(part, room))
    return part !== null && typeof part === 'object' ? structuredClone(part) : part
  }
  // A value of its own, with a bound of its own.
  function alone(node, scope) {
    if (bound === undefined) return evaluate(node, scope)
    const outer = room, reads = kept.length, found = wrong?.length
    room = bound
    try {
      return evaluate(node, scope)
    } catch (error) {
      if (error !== beyond) throw error
      kept.length = reads
      if (wrong) wrong.length = found
      return fail('VALUE_SIZE', node.at)
    } finally {
      room = outer
    }
  }
  function evaluate(node, scope) {
    const run = child => evaluate(child, scope)
    const fields = read => Object.fromEntries(node.fields.map(([k,v]) => [k, read(v)]))
    switch (node.kind) {
      case 'from': {
        const value = read(node.value, scope, node.at, fail, wrong !== undefined, taken)
        if (scope === context && value !== undefined) bound === undefined ? onRead(node.value, value) : kept.push([node.value, value])
        return value
      }
      case 'value': return taken(node.value)
      case 'array':
        brackets(node.entries.length)
        return whole(node.entries.map(run))
      case 'object':
        brackets(node.fields.length, node.fields.map(([key]) => key))
        return whole(fields(run))
      case 'choose': {
        const condition = alone(node.when, scope)
        if (condition === undefined) return
        if (typeof condition !== 'boolean') return fail('EXPECTED_BOOLEAN', node.when.at)
        return run(condition ? node.yes : node.no)
      }
      case 'project': {
        const source = alone(node.source, scope)
        const list = Array.isArray(source)
        if (source !== undefined && !list) fail('EXPECTED_ARRAY', node.source.at)
        const capture = fields(child => alone(child, scope))
        if (list) brackets(source.length)
        return list ? whole(source.map((item, index) => evaluate(node.body, { item, index, capture }))) : undefined
      }
    }
  }
  const value = alone(bindingTree(binding, location), context)
  for (const [pointer, read] of kept) onRead(pointer, read)
  return value
}

// Project bodies cannot see the graph. Their source and captures are in parent scope.
export function checkReads(node, check) {
  if (node.kind === 'from') check(node.parts, node.at)
  if (node.source) checkReads(node.source, check)
  if (node.fields) for (const [,child] of node.fields) checkReads(child, check)
  if (node.entries) for (const child of node.entries) checkReads(child, check)
  if (node.when) for (const child of [node.when, node.yes, node.no]) checkReads(child, check)
}

// What is known on entry to each step, over every path that leads to it.
// `left` maps each step completed on all of those paths to the edges by which
// it may have been left. `seen` does the same for steps completed on any path.
// `entered` lists the edges that lead straight here.
export function flow(graph) {
  const { start, steps } = graph ?? {}
  if (!steps || typeof steps !== 'object' || Array.isArray(steps)) problem('INVALID_STEPS', '/steps')
  const names = Object.keys(steps).sort()
  if (typeof start !== 'string' || !Object.hasOwn(steps, start)) problem('UNKNOWN_START', '/start')
  const incoming = new Map(names.map(name => [name, 0]))
  const edges = new Map()
  for (const name of names) {
    if (!/^[a-z][a-zA-Z0-9]*$/.test(name)) problem('INVALID_NAME', '/steps')
    const { exits, terminal = false } = steps[name] ?? {}
    const path = '/steps/' + name + '/exits'
    if (!Array.isArray(exits) || terminal !== (exits.length === 0)) problem('INVALID_EXIT', path)
    edges.set(name, exits)
    exits.forEach((edge, i) => {
      const { target, produces } = edge ?? {}
      if (!incoming.has(target)) problem('UNKNOWN_TARGET', path + '/' + i + '/target')
      if (typeof produces !== 'boolean') problem('INVALID_EDGE', path + '/' + i + '/produces')
      incoming.set(target, incoming.get(target) + 1)
    })
  }
  const reachable = new Set([start])
  for (const name of reachable) for (const edge of edges.get(name)) reachable.add(edge.target)
  for (const name of names) if (!reachable.has(name)) problem('UNREACHABLE', '/steps/' + name)

  const known = new Map(names.map(name => [name, { entered: [], left: undefined, seen: new Map() }]))
  known.get(start).left = new Map()
  const ready = names.filter(name => incoming.get(name) === 0)
  for (const name of ready) {
    const { left, seen } = known.get(name)
    for (const exit of edges.get(name)) {
      const target = known.get(exit.target)
      target.entered.push({ step: name, exit })
      for (const [step, exits] of [...seen, [name, [exit]]])
        target.seen.set(step, new Set([...(target.seen.get(step) ?? []), ...exits]))
      const sent = new Map(left).set(name, new Set([exit]))
      if (target.left) {
        // Keep steps completed on both paths, with the edges of either.
        for (const [step, exits] of target.left) {
          if (sent.has(step)) target.left.set(step, new Set([...exits, ...sent.get(step)]))
          else target.left.delete(step)
        }
      } else target.left = sent
      incoming.set(exit.target, incoming.get(exit.target) - 1)
      if (!incoming.get(exit.target)) ready.push(exit.target)
    }
  }
  if (ready.length !== names.length) problem('CYCLE_UNSUPPORTED', '/steps')
  return known
}

// A step has an output only if every edge it may have taken produces one.
export const produced = exits => exits !== undefined && [...exits].every(exit => exit.produces)

export function analyze(graph, onRead = () => {}) {
  const known = flow(graph)
  const { steps, outcomes = false } = graph
  const names = Object.keys(steps).sort()
  for (const name of names) {
    const { left, entered } = known.get(name)
    function check(parts, path) {
      const [root, producer, field] = parts
      if (outcomes && root === 'entry') {
        if (!entered.length) problem('ENTRY_UNAVAILABLE', path)
      } else if (outcomes && root === 'steps' && field === 'outcome') {
        if (!left.has(producer)) problem('OUTCOME_UNAVAILABLE', path)
      } else if (root !== 'input') {
        if (root !== 'steps' || field !== 'output') problem('INVALID_READ', path)
        if (!produced(left.get(producer))) problem('OUTPUT_UNAVAILABLE', path)
      }
      onRead({ consumer: name, parts, path })
    }
    const path = '/steps/' + name
    const reads = Object.hasOwn(steps[name], 'reads') ? steps[name].reads : []
    if (!Array.isArray(reads)) problem('INVALID_READ', path + '/reads')
    reads.forEach((pointer, index) => {
      const at = path + '/reads/' + index
      check(tokens(pointer, at), at)
    })
    for (const [field, binding] of Object.entries(steps[name].bindings ?? {})) {
      checkReads(bindingTree(binding, path + '/' + field), check)
    }
    if (Object.hasOwn(steps[name], 'binding')) {
      checkReads(bindingTree(steps[name].binding, path + '/binding'), check)
    }
  }
  return Object.fromEntries(names.map(name => {
    const { left } = known.get(name)
    return [name, [...left.keys()].filter(step => produced(left.get(step))).sort()]
  }))
}
