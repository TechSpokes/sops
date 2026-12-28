// Experimental conformance helper. Only the caller supplies resource bytes.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import Ajv from 'ajv/dist/2020.js'

const schema = JSON.parse(readFileSync(new URL('../schemas/resource-lock/1.0.0.schema.json', import.meta.url)))
const valid = new Ajv().compile(schema)
// Local test-runner limits, independent of the portable lock format.
const depthLimit = 64

function fail(code, key) {
  throw new Error(code + ' ' + key)
}

function uri(value, base) {
  if (typeof value !== 'string' || /[^A-Za-z0-9._~:/%-]/.test(value)) fail('INVALID_URI', value)
  if (/^urn:uuid:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) return value.toLowerCase()
  // Limit escapes to unreserved characters. Never turn encoded delimiters into paths.
  value = value.replace(/%([a-f0-9]{2})/gi, (_, hex) => {
    const character = String.fromCharCode(parseInt(hex, 16))
    if (!/[A-Za-z0-9._~-]/.test(character)) fail('INVALID_URI', value)
    return character
  })
  if (value.includes('%') || value.startsWith('//')) fail('INVALID_URI', value)
  if (value === '' && base) return base
  if (/^[^/]*:/.test(value) && !/^https:\/\/[^/]/i.test(value)) fail('INVALID_URI', value)
  let parsed
  try {
    parsed = new URL(value, base)
  } catch {
    fail('INVALID_URI', value)
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || /[?#]/.test(parsed.href)) {
    fail('INVALID_URI', value)
  }
  return parsed.href
}

// Visit schema positions only. Data in examples, const and default can contain $id.
export function* children(node) {
  for (const key of ['$defs', 'properties', 'patternProperties', 'dependentSchemas']) {
    yield* Object.values(node[key] ?? {})
  }
  for (const key of ['prefixItems', 'allOf', 'anyOf', 'oneOf']) {
    if (Array.isArray(node[key])) yield* node[key]
  }
  for (const key of ['items', 'contains', 'additionalProperties', 'propertyNames', 'not',
    'if', 'then', 'else', 'unevaluatedItems', 'unevaluatedProperties', 'contentSchema']) {
    if (Object.hasOwn(node, key)) yield node[key]
  }
}

function indexSchemas(documents, identities) {
  const targets = []
  function walk(node, base, depth = 0) {
    if (depth > depthLimit) fail('SCHEMA_DEPTH', base)
    if (typeof node === 'boolean') return
    if (!node || typeof node !== 'object' || Array.isArray(node)) fail('INVALID_SCHEMA', base)
    if (depth && '$id' in node) {
      base = uri(node.$id, base)
      if (identities.has(base)) fail('DUPLICATE_ID', base)
      identities.add(base)
      node.$id = base
    }
    if ('$schema' in node && node.$schema !== schema.$schema) fail('DIALECT_MISMATCH', base)
    if ('$dynamicRef' in node || '$dynamicAnchor' in node) fail('UNSUPPORTED_DYNAMIC', base)
    if ('$anchor' in node) {
      if (typeof node.$anchor !== 'string' || !/^[a-z_][-a-z0-9._]*$/i.test(node.$anchor)) fail('INVALID_ANCHOR', base)
      const key = base + '#' + node.$anchor
      if (identities.has(key)) fail('DUPLICATE_ID', key)
      identities.add(key)
    }
    if ('$ref' in node) {
      if (typeof node.$ref !== 'string') fail('INVALID_SCHEMA', base)
      const [path, fragment, extra] = node.$ref.split('#')
      // Ajv normalizes "#/" to the root, which would silently select the wrong value.
      if (extra !== undefined || fragment === '/' ||
          (fragment && !/^(?:[a-z_][-a-z0-9._]*|\/(?:[a-z0-9_$./-]|~[01])*)$/i.test(fragment))) {
        fail('INVALID_FRAGMENT', base)
      }
      const target = uri(path, base)
      node.$ref = target + (fragment ? '#' + fragment : '')
      targets.push(fragment && !fragment.startsWith('/') ? node.$ref : target)
    }
    for (const child of children(node)) walk(child, base, depth + 1)
  }
  for (const doc of documents.values()) walk(doc, doc.$id)
  for (const target of targets) if (!identities.has(target)) fail('UNRESOLVED_REFERENCE', target)
}

export function resolve(lock, sources) {
  return resolvePackage(lock, sources).documents
}

export function resolvePackage(lock, sources) {
  if (!valid(lock)) fail('INVALID_LOCK', valid.errors[0].instancePath || '/')
  const entries = new Map()
  const identities = new Set()
  for (const entry of lock.resources) {
    if (entries.has(entry.alias)) fail('DUPLICATE_ALIAS', entry.alias)
    if (uri(entry.id) !== entry.id || uri(entry.retrieval) !== entry.retrieval) fail('INVALID_URI', entry.alias)
    if (identities.has(entry.id)) fail('DUPLICATE_ID', entry.id)
    identities.add(entry.id)
    entries.set(entry.alias, entry)
  }

  // Imports define package order. Recursive data references belong to the validator.
  const visiting = new Set()
  const documents = new Map()
  function visit(alias) {
    if (documents.has(alias)) return
    if (visiting.has(alias)) fail('IMPORT_CYCLE', alias)
    if (visiting.size >= depthLimit) fail('IMPORT_DEPTH', alias)
    const entry = entries.get(alias)
    if (!entry) fail('MISSING_IMPORT', alias)
    visiting.add(alias)
    for (const dependency of entry.imports) visit(dependency)
    visiting.delete(alias)

    if (!sources.has(entry.retrieval)) fail('RETRIEVAL_DENIED', alias)
    const bytes = sources.get(entry.retrieval)
    if (bytes == null) fail('MISSING_RESOURCE', alias)
    const digest = createHash('sha256').update(bytes).digest('hex')
    if ('sha256-' + digest !== entry.integrity) fail('INTEGRITY_MISMATCH', alias)
    let doc
    try {
      doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    } catch {
      fail('INVALID_DOCUMENT', alias)
    }
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) fail('INVALID_DOCUMENT', alias)
    if ('$schema' in doc && doc.$schema !== entry.dialect) fail('DIALECT_MISMATCH', alias)
    const id = '$id' in doc ? uri(doc.$id, entry.retrieval) : entry.retrieval
    if (id !== entry.id) fail('IDENTITY_MISMATCH', alias)
    documents.set(alias, { ...doc, $id: id, $schema: entry.dialect })
  }
  visit(lock.entry)
  for (const alias of entries.keys()) if (!documents.has(alias)) fail('UNUSED_RESOURCE', alias)
  indexSchemas(documents, identities)
  return { documents, identities }
}

export function bundle(documents, entry) {
  const root = documents.get(entry)
  return { $schema: root.$schema, $defs: Object.fromEntries(documents), $ref: root.$id }
}

export function validator(lock, sources, bundled = false) {
  const documents = resolve(lock, sources)
  const ajv = new Ajv({ strict: true })
  ajv.addKeyword('$anchor')
  try {
    if (bundled) {
      // Reload the serialized compound as individual resources. Compiling a
      // wrapper directly can recurse in Ajv for a root with only a local $ref.
      const packed = JSON.parse(JSON.stringify(bundle(documents, lock.entry)))
      for (const doc of Object.values(packed.$defs)) ajv.addSchema(doc)
      return ajv.compile({ $ref: packed.$ref })
    }
    for (const doc of documents.values()) ajv.addSchema(doc)
    return ajv.compile({ $ref: documents.get(lock.entry).$id })
  } catch (error) {
    if (error.missingRef) fail('UNRESOLVED_REFERENCE', error.missingRef)
    fail('INVALID_SCHEMA', lock.entry)
  }
}
