import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml'
import { analyze, bindingTree, checkReads } from './bindings.mjs'

const schema = name => JSON.parse(readFileSync(new URL('../schemas/' + name + '/1.0.0.schema.json', import.meta.url)))
const ajv = new Ajv({ ownProperties: true })
ajv.addSchema(schema('composition')).addSchema(schema('binding'))
const original = ajv.compile(schema('workflow'))
const advanced = ajv.compile(JSON.parse(readFileSync(new URL('../schemas/workflow/1.1.0.schema.json', import.meta.url))))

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
  const valid = doc?.schemaVersion === '1.1.0' ? advanced : original
  if (!valid(doc)) {
    const error = valid.errors.reduce((a,b) => a.instancePath.length >= b.instancePath.length ? a : b)
    fail('INVALID_WORKFLOW', error.instancePath)
  }
  try {
    analyze(workflowGraph(doc))
  } catch (error) {
    if (!error.location) throw error
    fail(error.code, error.location)
  }
  return doc
}

// One graph supplies static availability, labels and source paths for both versions.
export function workflowGraph(doc) {
  const steps = Object.create(null)
  for (const [name, step] of Object.entries(doc.steps)) {
    const path = '/steps/' + name + '/'
    const reject = (code, field) => { throw Object.assign(Error(code), { code, location:path + field }) }
    const bindings = Object.create(null)
    const exits = []
    const ports = []
    function edge(label, produces = false) {
      const target = step[label]
      if (!Object.hasOwn(doc.steps, target)) reject('UNKNOWN_TARGET', label)
      exits.push({ label, target, produces })
    }
    function call(body, prefix = '') {
      if (!Object.hasOwn(doc.requires, body.call)) reject('UNKNOWN_SLOT', prefix + 'call')
      ports.push(body.call)
      bindings[prefix + 'input'] = body.input
    }
    function local(binding, field, roots) {
      checkReads(bindingTree(binding, path + field), ([root], location) => {
        if (!roots.includes(root)) throw Object.assign(Error('OUT_OF_SCOPE'), { code:'OUT_OF_SCOPE', location })
      })
    }
    let label
    if (step.call || step.parallel) {
      if (step.parallel) {
        label = 'parallel ' + step.join
        for (const key of Object.keys(step.parallel).sort()) call(step.parallel[key], 'parallel/' + key + '/')
      } else {
        call(step)
        label = step.call
        if (step.loop) {
          label += ' loop up to ' + step.loop.maxIterations
          local(step.loop.done, 'loop/done', ['state','index'])
          edge('exhausted', true)
        }
      }
      edge('success', true)
      edge('error')
    } else if (step.decide) {
      label = 'decide'
      bindings.decide = step.decide
      edge('then')
      edge('else')
    } else if (step.wait) {
      label = 'wait'
      bindings['wait/correlation'] = step.wait.correlation
      edge('received', true)
      edge('timeout')
    } else if (step.approval) {
      label = 'approval'
      bindings['approval/subject'] = step.approval.subject
      edge('approved', true)
      edge('rejected')
      edge('timeout')
    } else if (step.aggregate) {
      bindings.input = step.input
      label = 'flattenOne'
      if (step.aggregate !== 'flattenOne') {
        label = 'reduce'
        bindings['aggregate/seed'] = step.aggregate.seed
        local(step.aggregate.combine, 'aggregate/combine', ['state','item','index'])
      }
      edge('success', true)
    } else {
      if (step.fail && !Object.hasOwn(doc.provides.errors, step.fail)) reject('UNKNOWN_ERROR', 'fail')
      label = step.fail ? 'fail' : 'return'
      bindings[step.fail ? 'payload' : 'return'] = step.return ?? step.payload
    }
    steps[name] = { label, actor:step.actor ?? 'workflow', map:step.map, ports, bindings, exits, terminal: !exits.length }
  }
  return { start:doc.start, steps }
}
