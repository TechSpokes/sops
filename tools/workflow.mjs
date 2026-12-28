import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml'
import { analyze, bindingTree, checkReads } from './bindings.mjs'
import { stepShape } from './step-shape.mjs'
import { readable } from './value.mjs'

const schema = (name, version = '1.0.0') =>
  JSON.parse(readFileSync(new URL('../schemas/' + name + '/' + version + '.schema.json', import.meta.url)))
const ajv = new Ajv({ ownProperties: true })
ajv.addSchema(schema('composition')).addSchema(schema('composition','1.1.0')).addSchema(schema('binding'))
const formats = new Map(['1.0.0','1.1.0','1.2.0'].map(version => [version, ajv.compile(schema('workflow', version))]))

// One finding in words: its code, its place, the field inside a value that
// is read whole, and what was expected and found there. `where` adds the
// line in the source.
export const describeFinding = ({ code, location, path, expected, found }, where = '') => code + ' ' + location + where +
  (path ? ', field ' + path : '') +
  (expected ? ', expected ' + (expected.join(', ') || 'nothing') + ', found ' + (found.join(', ') || 'nothing') : '')

// Catalog matching and payload validation require a separate locked composition.
export const readWorkflow = (source, file) => openWorkflow(source, file).doc

// `fail` reports a problem at a pointer with its line in the source. With
// `findings` it reports everything that is wrong, each with its own line.
export function openWorkflow(source, file = '<input>') {
  const lineCounter = new LineCounter()
  const tree = parseDocument(source, { lineCounter, uniqueKeys: true, logLevel: 'silent' })
  function place(pointer, offset) {
    const path = pointer.split('/').slice(1).map(s => s.replaceAll('~1','/').replaceAll('~0','~'))
    while (offset === undefined && path.length) {
      offset = tree.getIn(path, true)?.range?.[0]
      path.pop()
    }
    const { line, col } = lineCounter.linePos(offset ?? tree.contents?.range?.[0] ?? 0)
    return { line, col }
  }
  function fail(code, pointer, offset, findings) {
    const { line, col } = place(pointer, offset)
    const where = ' at ' + file + ':' + line + ':' + col
    const all = findings?.map(finding => ({ ...finding, ...place(finding.location) }))
    const message = all?.length === 1 ? describeFinding(all[0], where) : code + ' ' + pointer + where + (all ?
      ': ' + all.length + ' fields are wrong: ' + all.map(f => describeFinding(f, ' at ' + f.line + ':' + f.col)).join('; ') : '')
    throw Object.assign(new Error(message), { code, pointer, file, line, col, ...(all && { findings: all }) })
  }
  const problem = tree.errors[0] ?? tree.warnings[0]
  if (problem) fail(problem.code, '', problem.pos[0])
  if (tree.directives.yaml.version !== '1.2') fail('UNSUPPORTED_YAML', '', 0)

  // Since 1.2.0 a number is any that a double holds, and the schema decides
  // where a whole one is needed. Earlier versions take whole numbers only.
  const free = isMap(tree.contents) && tree.get('schemaVersion') === '1.2.0'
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
    } else if (typeof node.value === 'number') {
      if (free ? !readable(node.source) : !Number.isSafeInteger(node.value) || String(node.value) !== node.source) reject('INVALID_NUMBER')
      // A negative zero is zero: both are written `0`.
      if (node.value === 0) node.value = 0
    }
  }
  inspect(tree.contents, 0)
  const doc = tree.toJS()
  const valid = formats.get(doc?.schemaVersion) ?? formats.get('1.0.0')
  if (!valid(doc)) {
    const error = valid.errors.reduce((a,b) => a.instancePath.length >= b.instancePath.length ? a : b)
    fail('INVALID_WORKFLOW', error.instancePath)
  }
  try {
    analyze(workflowGraph(doc))
    return { doc, fail }
  } catch (error) {
    if (!error.location) throw error
    fail(error.code, error.location)
  }
}

// One graph supplies static availability, labels and source paths for every version.
export function workflowGraph(doc) {
  const steps = Object.create(null)
  for (const [name, step] of Object.entries(doc.steps)) {
    const path = '/steps/' + name + '/'
    const reject = (code, field) => { throw Object.assign(Error(code), { code, location:path + field }) }
    const { bindings, locals, exits, terminal } = stepShape(step)
    const calls = step.parallel ? Object.keys(step.parallel).sort().map(key => [step.parallel[key], 'parallel/' + key + '/call']) :
      step.call ? [[step, 'call']] : []
    for (const [{ call }, field] of calls) if (!Object.hasOwn(doc.requires, call)) reject('UNKNOWN_SLOT', field)
    for (const { field, binding, roots } of locals) {
      checkReads(bindingTree(binding, path + field), ([root], location) => {
        if (!roots.includes(root)) throw Object.assign(Error('OUT_OF_SCOPE'), { code:'OUT_OF_SCOPE', location })
      })
    }
    for (const { edge, target } of exits) if (!Object.hasOwn(doc.steps, target)) reject('UNKNOWN_TARGET', edge)
    if (step.fail && !Object.hasOwn(doc.provides.errors, step.fail)) reject('UNKNOWN_ERROR', 'fail')
    steps[name] = { label:label(step), actor:step.actor ?? 'workflow', map:step.map,
      ports:calls.map(([{ call }]) => call), bindings, exits, terminal }
  }
  return { start:doc.start, steps, outcomes:!['1.0.0','1.1.0'].includes(doc.schemaVersion) }
}

function label(step) {
  if (step.parallel) return 'parallel ' + step.join
  if (step.call) return step.call + (step.loop ? ' loop up to ' + step.loop.maxIterations : '')
  if (step.aggregate) return step.aggregate === 'flattenOne' ? 'flattenOne' : 'reduce'
  return ['decide','route','wait','approval','fail','return'].find(form => step[form])
}
