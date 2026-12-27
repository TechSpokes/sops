import { readFileSync } from 'node:fs'
import Ajv from 'ajv/dist/2020.js'

const grammar = JSON.parse(readFileSync(new URL('../schemas/binding/1.0.0.schema.json', import.meta.url)))
const valid = new Ajv({ ownProperties: true }).compile(grammar)
const escape = key => key.replaceAll('~', '~0').replaceAll('/', '~1')

function problem(code, location) {
  throw Object.assign(new Error(code + ' ' + location), { code, location })
}

function tokens(pointer, location) {
  if (typeof pointer !== 'string' || (pointer !== '' && !pointer.startsWith('/')) ||
      /~(?![01])/.test(pointer)) problem('INVALID_POINTER', location)
  return pointer.split('/').slice(1).map(t => t.replaceAll('~1', '/').replaceAll('~0', '~'))
}

function read(pointer, context, path) {
  let current = context
  for (const token of tokens(pointer, path)) {
    if (current === null || typeof current !== 'object' ||
        (Array.isArray(current) && !/^(0|[1-9][0-9]*)$/.test(token)) ||
        !Object.hasOwn(current, token)) problem('MISSING_VALUE', path)
    current = current[token]
  }
  return structuredClone(current)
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
// body follow from the reported source and captures.
export function readBinding(binding, context, location = '/binding', onRead = () => {}) {
  function evaluate(node, scope) {
    const run = child => evaluate(child, scope)
    const fields = () => Object.fromEntries(node.fields.map(([k,v]) => [k, run(v)]))
    switch (node.kind) {
      case 'from': {
        const value = read(node.value, scope, node.at)
        if (scope === context) onRead(node.value, value)
        return value
      }
      case 'value': return structuredClone(node.value)
      case 'array': return node.entries.map(run)
      case 'object': return fields()
      case 'choose': {
        const condition = run(node.when)
        if (typeof condition !== 'boolean') problem('EXPECTED_BOOLEAN', node.when.at)
        return run(condition ? node.yes : node.no)
      }
      case 'project': {
        const source = run(node.source)
        if (!Array.isArray(source)) problem('EXPECTED_ARRAY', node.source.at)
        const capture = fields()
        return source.map((item, index) => evaluate(node.body, { item, index, capture }))
      }
    }
  }
  return evaluate(bindingTree(binding, location), context)
}

// Project bodies cannot see the graph. Their source and captures are in parent scope.
export function checkReads(node, check) {
  if (node.kind === 'from') check(node.parts, node.at)
  if (node.source) checkReads(node.source, check)
  if (node.fields) for (const [,child] of node.fields) checkReads(child, check)
  if (node.entries) for (const child of node.entries) checkReads(child, check)
  if (node.when) for (const child of [node.when, node.yes, node.no]) checkReads(child, check)
}

export function analyze(graph, onRead = () => {}) {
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

  // Intersect guarantees from all predecessors. A failure edge can reach the
  // same destination as a success edge without making the result available.
  const available = new Map([[start, new Set()]])
  const ready = names.filter(name => incoming.get(name) === 0)
  for (const name of ready) {
    for (const { target, produces } of edges.get(name)) {
      const sent = new Set(available.get(name))
      if (produces) sent.add(name)
      const prior = available.get(target)
      available.set(target, prior ? new Set([...prior].filter(k => sent.has(k))) : sent)
      incoming.set(target, incoming.get(target) - 1)
      if (!incoming.get(target)) ready.push(target)
    }
  }
  if (ready.length !== names.length) problem('CYCLE_UNSUPPORTED', '/steps')
  for (const name of names) {
    function check(parts, path) {
      const [root, producer, field] = parts
      if (root !== 'input') {
        if (root !== 'steps' || field !== 'output') problem('INVALID_READ', path)
        if (!available.get(name).has(producer)) problem('OUTPUT_UNAVAILABLE', path)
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
  return Object.fromEntries(names.map(name => [name, [...available.get(name)].sort()]))
}
