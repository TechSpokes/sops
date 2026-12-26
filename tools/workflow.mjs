import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml'
import { analyze } from './bindings.mjs'

const schema = name => JSON.parse(readFileSync(new URL('../schemas/' + name + '/1.0.0.schema.json', import.meta.url)))
const ajv = new Ajv({ ownProperties: true })
ajv.addSchema(schema('composition')).addSchema(schema('binding'))
const valid = ajv.compile(schema('workflow'))

// Catalog matching and payload validation require a separate locked composition.
export function readWorkflow(source, file = '<input>') {
  const lineCounter = new LineCounter()
  const tree = parseDocument(source, { lineCounter, uniqueKeys: true, logLevel: 'silent' })
  function fail(code, pointer, offset) {
    const path = pointer.split('/').slice(1).map(s => s.replaceAll('~1','/').replaceAll('~0','~'))
    while (offset === undefined && path.length) {
      offset = tree.getIn(path, true)?.range?.[0]
      path.pop()
    }
    const { line, col } = lineCounter.linePos(offset ?? tree.contents?.range?.[0] ?? 0)
    throw Object.assign(new Error(code + ' ' + pointer + ' at ' + file + ':' + line + ':' + col),
      { code, pointer, file, line, col })
  }
  const problem = tree.errors[0] ?? tree.warnings[0]
  if (problem) fail(problem.code, '', problem.pos[0])
  if (tree.directives.yaml.version !== '1.2') fail('UNSUPPORTED_YAML', '', 0)

  // Validate before converting YAML keys or recursively checking bindings.
  function inspect(node, depth) {
    if (!node) return
    const reject = code => fail(code, '', node.range[0])
    if (depth > 128) reject('DOCUMENT_DEPTH')
    if (isAlias(node) || node.tag || node.anchor) reject('UNSUPPORTED_YAML')
    if (isMap(node)) {
      for (const { key, value } of node.items) {
        if (!isScalar(key) || typeof key.value !== 'string' || key.tag || key.anchor) reject('INVALID_KEY')
        inspect(value, depth + 1)
      }
    } else if (isSeq(node)) {
      for (const item of node.items) inspect(item, depth + 1)
    } else if (typeof node.value === 'number' &&
      (!Number.isSafeInteger(node.value) || String(node.value) !== node.source)) reject('INVALID_NUMBER')
  }
  inspect(tree.contents, 0)
  const doc = tree.toJS()
  if (!valid(doc)) {
    const error = valid.errors.reduce((a,b) => a.instancePath.length >= b.instancePath.length ? a : b)
    fail('INVALID_WORKFLOW', error.instancePath)
  }
  const steps = Object.create(null)
  const fields = new Map()
  for (const [name, step] of Object.entries(doc.steps)) {
    const path = '/steps/' + name
    if (Object.hasOwn(step, 'call')) {
      if (!Object.hasOwn(doc.requires, step.call)) fail('UNKNOWN_SLOT', path + '/call')
      for (const edge of ['success','error']) {
        if (!Object.hasOwn(doc.steps, step[edge])) fail('UNKNOWN_TARGET', path + '/' + edge)
      }
      fields.set(name, 'input')
      steps[name] = { binding: step.input, exits: [
        { target: step.success, produces: true },
        { target: step.error, produces: false }
      ] }
    } else {
      if (step.fail && !Object.hasOwn(doc.provides.errors, step.fail)) fail('UNKNOWN_ERROR', path + '/fail')
      fields.set(name, step.fail ? 'payload' : 'return')
      steps[name] = { terminal: true, exits: [], binding: step.return ?? step.payload }
    }
  }
  try {
    analyze({ start: doc.start, steps })
  } catch (error) {
    if (!error.location) throw error
    fail(error.code, error.location.replace(/^\/steps\/(\w+)\/binding/, (_, name) => '/steps/' + name + '/' + fields.get(name)))
  }
  return doc
}
