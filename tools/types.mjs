// Write TypeScript types for the operations of a catalog. See docs/types.md.
// node tools/types.mjs DEPENDENCIES [OUTPUT.d.ts]
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { annotations } from './compatibility.mjs'
import { lockedDocuments } from './locked-schemas.mjs'
import { loadDependencies } from './plan-example.mjs'
import { catalogDigest } from './plan.mjs'

const primitives = { string: 'string', number: 'number', integer: 'number', boolean: 'boolean', null: 'null' }
// These keywords describe the type, limit its values or are only notes.
const known = new Set([...annotations, '$ref',
  'type', 'const', 'enum', 'anyOf', 'oneOf', 'properties', 'required', 'additionalProperties', 'items',
  'minLength', 'maxLength', 'pattern', 'format', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'minItems', 'maxItems', 'uniqueItems', 'minProperties', 'maxProperties'])
const beside = new Set([...annotations, '$ref'])
const pascal = text => text.split(/[^A-Za-z0-9]+/).filter(Boolean).map(part => part[0].toUpperCase() + part.slice(1)).join('')
const quoted = key => /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key)
const literal = value => JSON.stringify(value)

export function types({ catalog, catalogIntegrity, lock, sources }) {
  if (catalogDigest(catalog) !== catalogIntegrity) throw Error('CATALOG_DRIFT')
  // The text of each schema is enough. No value is checked here.
  const document = lockedDocuments(lock, sources)
  const taken = new Set(['Answer', 'Call', 'Record', 'Result', 'Promise'])
  const names = new Map()
  const declarations = new Map()
  const report = []

  // The path of an identifier without its host. A second use gets a number.
  // Every name made with one of the endings has to be free.
  function unique(uri, endings = ['']) {
    const [, path] = /^[a-z]+:\/\/[^/]*(.*)$/i.exec(uri) ?? [, uri]
    let base = pascal(path)
    if (!/^[A-Z]/.test(base)) base = 'T' + base
    let name = base
    for (let n = 2; endings.some(ending => taken.has(name + ending)); n++) name = base + '_' + n
    for (const ending of endings) taken.add(name + ending)
    return name
  }
  // Declare a referenced schema once. The name is known before the body, so
  // a schema can refer to itself.
  function reference(ref) {
    if (!names.has(ref)) {
      names.set(ref, unique(ref))
      const schema = document(ref)
      if (schema === undefined) throw Error('UNRESOLVED_REFERENCE ' + ref)
      const body = render(schema, ref + (ref.includes('#') ? '' : '#'))
      declarations.set(ref, '/** ' + ref.replaceAll('*/', '* /') + ' */\nexport type ' + names.get(ref) + ' = ' + body + '\n')
    }
    return names.get(ref)
  }
  function unknown(at, keywords) {
    report.push({ schema: at, keywords })
    return 'unknown'
  }
  const union = parts => {
    const all = [...new Set(parts)]
    return all.includes('unknown') ? 'unknown' : all.join(' | ')
  }
  const child = (at, ...keys) => at + keys.map(key => '/' + String(key).replaceAll('~', '~0').replaceAll('/', '~1')).join('')

  function render(schema, at) {
    if (schema === true) return 'unknown'
    if (schema === false) return 'never'
    const other = Object.keys(schema).filter(key => !known.has(key))
    if (other.length) return unknown(at, other)
    if (schema.$ref !== undefined) {
      const extra = Object.keys(schema).filter(key => !beside.has(key))
      return extra.length ? unknown(at, extra) : reference(schema.$ref)
    }
    if (Object.hasOwn(schema, 'const')) return literal(schema.const)
    if (schema.enum) return union(schema.enum.map(literal))
    for (const key of ['anyOf', 'oneOf']) if (schema[key]) {
      // Keywords next to the alternatives would have to be merged with each.
      const extra = ['type', 'anyOf', 'oneOf', 'properties', 'required', 'additionalProperties', 'items'].filter(k => k !== key && Object.hasOwn(schema, k))
      return extra.length ? unknown(at, [key, ...extra]) : union(schema[key].map((option, i) => render(option, child(at, key, i))))
    }
    // Without a type the schema admits values of any other type.
    if (!schema.type) return Object.keys(schema).some(key => ['properties', 'items', 'required'].includes(key)) ? unknown(at, ['type']) : 'unknown'
    return union([schema.type].flat().map(type => primitives[type] ?? (type === 'array' ? list(schema, at) : object(schema, at))))
  }
  function list({ items = true }, at) {
    const item = render(items, child(at, 'items'))
    return (/^[\w]+$/.test(item) ? item : '(' + item + ')') + '[]'
  }
  function object({ properties = {}, required = [], additionalProperties = true }, at) {
    const fields = Object.entries(properties).map(([key, value]) =>
      quoted(key) + (required.includes(key) ? '' : '?') + ': ' + render(value, child(at, 'properties', key)))
    for (const key of required) if (!Object.hasOwn(properties, key)) fields.push(quoted(key) + ': unknown')
    if (typeof additionalProperties === 'object') {
      // TypeScript applies an index type to the named fields as well.
      const rest = render(additionalProperties, child(at, 'additionalProperties'))
      fields.push('[key: string]: ' + (fields.length ? 'unknown' : rest))
    } else if (additionalProperties) fields.push('[key: string]: unknown')
    else if (!fields.length) return 'Record<string, never>'
    return '{ ' + fields.join('; ') + ' }'
  }

  const operations = catalog.map(op => {
    const name = unique(op.contract + '/' + op.operation, ['Input', 'Output', 'Error', 'Handler'])
    const errors = Object.entries(op.errors).map(([code, { $ref }]) => '{ code: ' + literal(code) + '; value: ' + reference($ref) + ' }')
    const lines = ['/** ' + op.operation + ' of ' + op.contract + ' */',
      'export type ' + name + 'Input = ' + reference(op.input.$ref),
      'export type ' + name + 'Output = ' + reference(op.output.$ref),
      'export type ' + name + 'Error = ' + (errors.join(' | ') || 'never')]
    // The engine evaluates a pure operation. Nobody implements it.
    if (op.effects !== 'pure') lines.push('export type ' + name + 'Handler = (input: ' + name + 'Input, call: Call' +
      (op.businessKey ? ' & { businessKey: string }' : '') + ') =>\n  Answer<' + name + 'Output, ' + name + 'Error>')
    return lines.join('\n') + '\n'
  })
  const header = `// Generated by tools/types.mjs from an operation catalog. Do not edit.

/** Identity of one delivery. Every attempt at the same effect has the same \`effect\`. */
export type Call = { effect: string; attempt: number }
type Result<Output, Failure> = { ok: Output } | ([Failure] extends [never] ? never : { error: Failure })
/** The output or one declared error. Throw for anything else. */
export type Answer<Output, Failure> = Result<Output, Failure> | Promise<Result<Output, Failure>>
`
  const sorted = [...declarations].sort(([a], [b]) => a < b ? -1 : 1).map(([, text]) => text)
  return { text: [header, ...sorted, ...operations].join('\n'), report }
}

if (import.meta.main) {
  const [directory, output, ...rest] = process.argv.slice(2)
  if (!directory || rest.length) throw Error('Expected DEPENDENCIES [OUTPUT.d.ts]')
  const { text, report } = types(loadDependencies(pathToFileURL(directory + '/')))
  if (output) writeFileSync(output, text)
  else process.stdout.write(text)
  for (const { schema, keywords } of report) process.stderr.write('unknown ' + schema + ' ' + keywords.join(' ') + '\n')
}
