// Resolves references to schemas, written as OpenAPI writes them, and
// validates values against them. Reads local files only.
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import Ajv2020 from 'ajv/dist/2020.js'
import { parse } from 'yaml'
import { list, written } from './read.mjs'

// The published schemas, each under its `$id`. A reference to an `$id` is
// answered from these files: nothing is fetched.
const PUBLISHED = new Map(['unit', 'context', 'log'].map(name => {
  const path = fileURLToPath(new URL(`../../schemas/${name}/2.0.0.schema.json`, import.meta.url))
  return [JSON.parse(readFileSync(path, 'utf8')).$id, path]
}))

// The formats these tools enforce: seven of those JSON Schema defines. For any
// other the validator prints a warning, and the value is not checked.
const day = text => {
  const [, year, month, date] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)?.map(Number) ?? []
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  return month >= 1 && month <= 12 && date >= 1 && date <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
}
const time = text => /^([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?(z|[+-]([01]\d|2[0-3]):[0-5]\d)$/i.test(text)
const FORMATS = {
  date: day,
  time,
  'date-time': text => /^.{10}t/i.test(text) && day(text.slice(0, 10)) && time(text.slice(11)),
  duration: /^P(?!$)(\d+W|(\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+S)?)?)$/,
  email: /^[^\s@]+@[^\s@]+$/,
  uri: text => /^[a-z][a-z\d+.-]*:[^\s<>"{}|\\^`]+$/i.test(text) && URL.canParse(text),
  uuid: /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i
}

export function createSchemas(known = {}) {
  const files = new Map(Object.entries(known)) // path -> parsed document
  const registered = new Set()
  const ajv = new Ajv2020({ allErrors: true, strict: false, validateSchema: false, formats: FORMATS })
  const key = path => pathToFileURL(path).href

  const load = path => {
    if (!files.has(path)) {
      try { files.set(path, parse(readFileSync(path, 'utf8'))) } catch { files.set(path, null) }
    }
    return files.get(path)
  }
  const split = (ref, from) => {
    const hash = ref.indexOf('#')
    const file = hash < 0 ? ref : ref.slice(0, hash)
    return { path: PUBLISHED.get(file) ?? (file ? resolve(dirname(from), file) : from), pointer: hash < 0 ? '' : ref.slice(hash + 1) }
  }
  const walk = (document, pointer) => pointer.split('/').slice(1)
    .reduce((node, part) => node?.[part.replace(/~1/g, '/').replace(/~0/g, '~')], document)

  // Where a reference points: { path, pointer, node }, or null.
  const locate = (reference, from) => {
    if (!written(reference) || typeof reference.$ref !== 'string') return null
    const { path, pointer } = split(reference.$ref, from)
    const document = load(path)
    const node = document == null ? undefined : walk(document, pointer)
    return node === undefined ? null : { path, pointer, node }
  }

  // Gives a file to the validator with every reference made absolute, so
  // that a schema in one file can refer to a schema in another.
  const register = path => {
    if (registered.has(path)) return
    registered.add(path)
    const document = load(path)
    if (!written(document)) return
    const absolute = node => {
      if (Array.isArray(node)) return node.map(absolute)
      if (!written(node)) return node
      const copy = {}
      for (const [name, value] of Object.entries(node)) {
        if (name === '$ref' && typeof value === 'string') {
          const target = split(value, path)
          register(target.path)
          copy.$ref = `${key(target.path)}#${target.pointer}`
        } else copy[name] = absolute(value)
      }
      return copy
    }
    // A document of the format is not a schema. Only its components are.
    const source = 'sops' in document ? { components: document.components ?? {} } : document
    const copy = absolute(source)
    delete copy.$id
    ajv.addSchema(copy, key(path))
  }

  // Everything that is wrong with a value, one item for each.
  const problems = (reference, from, value) => {
    const target = locate(reference, from)
    if (!target) throw new Error(`UNKNOWN_SCHEMA ${reference?.$ref}`)
    register(target.path)
    const validate = ajv.getSchema(`${key(target.path)}#${target.pointer}`)
    if (!validate) throw new Error(`UNKNOWN_SCHEMA ${reference.$ref}`)
    return validate(value) ? [] : validate.errors.map(error => ({
      pointer: `#${error.instancePath}`,
      detail: error.keyword === 'required' ? `${error.params.missingProperty} is missing`
        : error.keyword === 'enum' ? `must be one of ${error.params.allowedValues.join(', ')}`
        : error.message
    }))
  }

  // Does the schema name the place? true, false, or null when the schema
  // does not say what it holds.
  const named = (reference, from, segments) => {
    const look = (node, path, rest, depth) => {
      if (!rest.length) return true
      if (depth > 64 || !written(node)) return null
      const answers = []
      if (typeof node.$ref === 'string') {
        const target = locate(node, path)
        if (target) answers.push(look(target.node, target.path, rest, depth + 1))
      }
      const [name, ...after] = rest
      if (written(node.properties) && name in node.properties) answers.push(look(node.properties[name], path, after, depth + 1))
      else if (written(node.additionalProperties)) answers.push(look(node.additionalProperties, path, after, depth + 1))
      else if (written(node.items) && /^\d+$/.test(name)) answers.push(look(node.items, path, after, depth + 1))
      else if (written(node.properties)) answers.push(false)
      for (const part of [...list(node.allOf), ...list(node.anyOf), ...list(node.oneOf)]) answers.push(look(part, path, rest, depth + 1))
      return answers.includes(true) ? true : answers.includes(false) ? false : null
    }
    return look(reference, from, segments, 0)
  }

  return { locate, problems, named }
}
