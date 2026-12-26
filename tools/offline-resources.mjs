// Experimental conformance helper. Only the caller supplies resource bytes.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import Ajv from 'ajv/dist/2020.js'

const schema = JSON.parse(readFileSync(new URL('../schemas/resource-lock/1.0.0.schema.json', import.meta.url)))
const valid = new Ajv().compile(schema)

function fail(code, key) {
  throw new Error(code + ' ' + key)
}

function uri(value, base) {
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

export function resolve(lock, sources) {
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
  return documents
}

export function validator(lock, sources, bundled = false) {
  const documents = resolve(lock, sources)
  const root = documents.get(lock.entry)
  const ajv = new Ajv({ strict: true })
  try {
    if (bundled) {
      return ajv.compile({
        $schema: root.$schema,
        $defs: Object.fromEntries(documents),
        $ref: root.$id
      })
    }
    for (const doc of documents.values()) ajv.addSchema(doc)
    return ajv.compile({ $ref: root.$id })
  } catch (error) {
    if (error.missingRef) fail('UNRESOLVED_REFERENCE', error.missingRef)
    fail('INVALID_SCHEMA', lock.entry)
  }
}
