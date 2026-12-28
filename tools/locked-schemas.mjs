// The schemas of a lock as a graph, and what a 1.2.0 workflow cannot use
// from it. See "Schemas that cannot be used" in docs/checking.md.
import Ajv from 'ajv/dist/2020.js'
import { escape } from './bindings.mjs'
import { perLock } from './canonical.mjs'
import { circles } from './circles.mjs'
import { resolve } from './offline-resources.mjs'
import { shallow } from './levels.mjs'
import { small, wellFormed } from './size.mjs'
import { calls } from './step-shape.mjs'
import { multiple } from './value.mjs'

// Every keyword of JSON Schema 2020-12. A validator passes over any other
// word in silence, so the check lists it. See `unknownWords`.
export const keywords = new Set(['$schema', '$vocabulary', '$id', '$ref', '$anchor', '$dynamicRef', '$dynamicAnchor',
  '$defs', '$comment', 'prefixItems', 'items', 'contains', 'additionalProperties', 'properties', 'patternProperties',
  'dependentSchemas', 'propertyNames', 'if', 'then', 'else', 'allOf', 'anyOf', 'oneOf', 'not', 'unevaluatedItems',
  'unevaluatedProperties', 'type', 'enum', 'const', 'multipleOf', 'maximum', 'exclusiveMaximum', 'minimum',
  'exclusiveMinimum', 'maxLength', 'minLength', 'pattern', 'maxItems', 'minItems', 'uniqueItems', 'maxContains',
  'minContains', 'maxProperties', 'minProperties', 'required', 'dependentRequired', 'format', 'contentEncoding',
  'contentMediaType', 'contentSchema', 'title', 'description', 'default', 'deprecated', 'readOnly', 'writeOnly',
  'examples'])
// The most steps on one way down. See `depth`.
export const deepest = 64

// Where a schema holds other schemas, as lists, single schemas and maps. A
// step of the first kind stays at the same value. A step of the second kind
// enters a property or an item. Definitions are held but never entered.
const sameValue = [['allOf', 'anyOf', 'oneOf'], ['not', 'if', 'then', 'else'], ['dependentSchemas']]
const inner = [['prefixItems'], ['items', 'contains', 'additionalProperties', 'propertyNames', 'unevaluatedItems',
  'unevaluatedProperties', 'contentSchema'], ['properties', 'patternProperties']]
const definitions = [[], [], ['$defs']]
const isSchema = value => value !== null && typeof value === 'object' && !Array.isArray(value)
function* held(node, [lists, singles, maps]) {
  for (const key of lists) if (Object.hasOwn(node, key) && Array.isArray(node[key]))
    for (const [index, child] of node[key].entries()) yield [key + '/' + index, child]
  for (const key of singles) if (Object.hasOwn(node, key)) yield [key, node[key]]
  for (const key of maps) if (Object.hasOwn(node, key) && isSchema(node[key]))
    for (const name of Object.keys(node[key]).sort()) yield [key + '/' + escape(name), node[key][name]]
}
const unescape = key => key.replaceAll('~1', '/').replaceAll('~0', '~')
const most = numbers => numbers.reduce((a, b) => a > b ? a : b, 0)

// `documents` are the resources of a verified lock. The reader has made each
// `$id` and `$ref` absolute.
export function schemaGraph(documents) {
  // Every resource and anchor, and the name of the place of each schema.
  const places = new Map()
  const names = new Map()
  function index(node, base, pointer) {
    if (!isSchema(node)) return
    if ('$id' in node) places.set(base = node.$id, node)
    if ('$id' in node) pointer = ''
    if ('$anchor' in node) places.set(base + '#' + node.$anchor, node)
    names.set(node, base + '#' + pointer)
    for (const kind of [definitions, sameValue, inner])
      for (const [key, child] of held(node, kind)) index(child, base, pointer + '/' + key)
  }
  for (const doc of documents.values()) index(doc)
  // The schema one reference names. A pointer starts at its resource.
  function lookup(ref) {
    const [resource, fragment = ''] = ref.split('#')
    if (!fragment.startsWith('/')) return places.get(fragment ? resource + '#' + fragment : resource)
    let node = places.get(resource)
    for (const key of fragment.split('/').slice(1).map(unescape))
      node = node && typeof node === 'object' && Object.hasOwn(node, key) ? node[key] : undefined
    return node
  }

  // What a schema leads to, by kind of step. A reference stays at the value.
  const steps = new WeakMap()
  function below(node) {
    if (!steps.has(node)) {
      const named = typeof node.$ref === 'string' ? lookup(node.$ref) : undefined
      steps.set(node, { same: [named, ...[...held(node, sameValue)].map(([, child]) => child)].filter(isSchema),
        inner: [...held(node, inner)].map(([, child]) => child).filter(isSchema) })
    }
    return steps.get(node)
  }
  // Fill `known` for a schema and everything it leads to by the steps of
  // `next`. `settle` gets each circle after all that it leads to.
  function explore(known, schema, next, settle) {
    if (known.has(schema)) return
    for (const set of circles([schema], node => known.has(node) ? [] : next(node)))
      if (!known.has(set[0])) settle(set, set.length > 1 || next(set[0]).includes(set[0]))
  }

  // The most steps a schema takes in a row at one value. A schema that
  // returns to itself that way is in `endless` and has no end.
  const rows = new WeakMap()
  const endless = new WeakSet()
  function row(schema) {
    if (!isSchema(schema)) return 0
    explore(rows, schema, node => below(node).same, (set, loops) => {
      for (const node of set) {
        if (loops) endless.add(node)
        rows.set(node, loops ? Infinity : most(below(node).same.map(child => 1 + rows.get(child))))
      }
    })
    return rows.get(schema)
  }
  // The steps of the longest way down from a schema. Schemas that lead to
  // each other by any step form a circle. A way that enters a circle takes
  // a step for each of its schemas, because a walk may pass them all before
  // it meets one again.
  const depths = new WeakMap()
  function depth(schema) {
    if (!isSchema(schema)) return 0
    const next = node => [...below(node).same, ...below(node).inner]
    explore(depths, schema, next, set => {
      const members = new Set(set)
      const beyond = set.flatMap(next).filter(child => !members.has(child)).map(child => 1 + depths.get(child))
      for (const node of set) depths.set(node, set.length - 1 + most(beyond))
    })
    return depths.get(schema)
  }

  // What is wrong with a schema or with any schema it uses: the words that
  // are no keywords, the schemas that return to themselves at one value,
  // each by its place, and the greatest depth.
  const surveys = new Map()
  function survey(ref) {
    if (surveys.has(ref)) return surveys.get(ref)
    const start = lookup(ref)
    const seen = new Set(isSchema(start) ? [start] : [])
    const found = { words: [], loops: [], depth: depth(start) }
    for (const node of seen) {
      const at = names.get(node) ?? ref
      for (const word of Object.keys(node).sort()) if (!keywords.has(word)) found.words.push(at + '/' + escape(word))
      if (row(node) === Infinity && endless.has(node)) found.loops.push(at)
      for (const child of [...below(node).same, ...below(node).inner]) seen.add(child)
    }
    surveys.set(ref, found)
    return found
  }
  return { lookup, row, survey }
}

// Every payload a plan checks a value against, by its reference.
export const payloads = plan => [...new Set([
  ...[plan.provides, ...plan.nodes.flatMap(calls).flatMap(call => [call.operation, call.reconcile])].filter(Boolean)
    .flatMap(operation => [operation.input, operation.output, ...Object.values(operation.errors ?? {})]),
  ...plan.nodes.flatMap(node => [node.wait?.reply, node.aggregate?.state, node.map?.item])
].filter(Boolean).map(payload => payload.$ref))].sort()

// A run of a 1.2.0 plan checks values with these. Every keyword of the
// draft is valid wherever it stands, `format` says nothing about a value, and
// the library reports nothing on its own.
function refuse(code, names) {
  throw Object.assign(new Error(code + ' ' + names.join(' ')), { code, names })
}
const unique = names => [...new Set(names)].sort()
const prepare = perLock(documents => {
  const schemas = new Ajv({ ownProperties: true, allowUnionTypes: true, strict: false, validateFormats: false, logger: false })
  // The library divides in binary floating point, where 0.07 is no
  // multiple of 0.01. The keyword decides on the decimal written forms.
  schemas.removeKeyword('multipleOf')
  schemas.addKeyword({ keyword: 'multipleOf', type: 'number', schemaType: 'number', validate: (of, value) => multiple(value, of) })
  const invalid = []
  for (const resource of documents.values()) {
    try {
      schemas.addSchema(resource)
    } catch {
      invalid.push(resource.$id)
    }
  }
  if (invalid.length) refuse('INVALID_SCHEMA', unique(invalid))
  // No schema is asked about a value that is too large or nested too deep.
  const checks = { validate: (ref, value) => small(value) && shallow(value) && wellFormed(value) && schemas.validate(ref, value) }
  return { schemas, checks, graph: schemaGraph(documents), usable: new Set() }
})

// The text of a locked schema by its reference. A tool that reads contracts
// and checks no value needs no more, so no library refuses a keyword there.
export function lockedDocuments(lock, sources) {
  const { graph } = prepare(lock, resolve(lock, sources))
  return ref => graph.lookup(ref)
}

// The schemas of a 1.2.0 plan, ready to check values with `validate`. A
// value of more than 16,777,216 bytes or 128 levels fits no schema. Refuses
// a lock with a resource that is no schema of the draft, and a plan that
// uses a schema that never ends, one that is too deep or one that cannot
// be prepared. Each error names all of its kind.
export function usableSchemas(plan, sources) {
  const { schemas, checks, graph, usable } = prepare(plan.lock, resolve(plan.lock, sources))
  const refs = payloads(plan).filter(ref => !usable.has(ref))
  const found = refs.map(ref => graph.survey(ref))
  const loops = unique(found.flatMap(survey => survey.loops))
  if (loops.length) refuse('SCHEMA_CYCLE', loops)
  const deep = refs.filter((ref, i) => found[i].depth > deepest)
  if (deep.length) refuse('SCHEMA_DEPTH', deep)
  const missing = []
  const invalid = []
  for (const ref of refs) {
    let schema
    try {
      schema = schemas.getSchema(ref)
    } catch (error) {
      if (error.missingRef) missing.push(error.missingRef)
      else invalid.push(ref)
      continue
    }
    if (!schema) refuse('UNLOCKED_PAYLOAD', [ref])
  }
  if (missing.length) refuse('UNRESOLVED_REFERENCE', unique(missing))
  if (invalid.length) refuse('INVALID_SCHEMA', invalid)
  for (const ref of refs) usable.add(ref)
  return checks
}

// The words in the schemas of a plan that are no keywords of the draft,
// each at its place. JSON Schema ignores such a word, so it restricts
// nothing and a typing mistake such as `minimun` stays unseen.
export function unknownWords(plan, sources) {
  const { graph } = prepare(plan.lock, resolve(plan.lock, sources))
  return unique(payloads(plan).flatMap(ref => graph.survey(ref).words))
}
