import { openWorkflow } from './workflow.mjs'
import { checkBindings, holder } from './check-bindings.mjs'
import { calls } from './step-shape.mjs'
import { verifyCheck } from './checks.mjs'
import { digest, ordered } from './canonical.mjs'
export { digest }
import { readFileSync } from 'node:fs'
import Ajv from 'ajv/dist/2020.js'
import { resolvePackage, validator } from './offline-resources.mjs'
import { unknownWords, usableSchemas } from './locked-schemas.mjs'

// Since 1.2.0 both decision forms compile to one node that selects by key.
const selection = step => step.decide
  ? { select: step.decide, type: 'boolean', cases: { true: step.then, false: step.else } }
  : { select: step.route, type: 'string', cases: step.cases, ...(step.else && { else: step.else }) }

// A structural projection. Catalog, behavior and resource lock checks must
// still succeed before a host can admit a plan for execution.
export function projectPlan(source) {
  const { plan, sourceMap, requires } = project(source)
  return { plan, sourceMap, requires }
}

function project(source, file) {
  const { doc, fail } = openWorkflow(source, file)
  const selects = !['1.0.0','1.1.0'].includes(doc.schemaVersion)
  const nodes = []
  const sourceMap = Object.create(null)
  for (const id of Object.keys(doc.steps).sort()) {
    const { call, actor, ...body } = doc.steps[id]
    sourceMap[id] = { pointer: '/steps/' + id, ...(actor && { actor }) }
    if (body.parallel) {
      body.parallel = Object.fromEntries(Object.entries(body.parallel).map(([key, { call, input }]) =>
        [key, { slot:call, operation:doc.requires[call], input }]))
    }
    nodes.push(call ? { id, slot: call, operation: doc.requires[call], ...body } :
      selects && (body.decide || body.route) ? { id, ...selection(body) } : { id, ...body })
  }
  const plan = ordered({ schemaVersion: doc.schemaVersion, workflow: doc.id, provides: doc.provides,
    start: doc.start, nodes })
  return { plan, sourceMap, requires: doc.requires, fail }
}

const ajv = new Ajv({ ownProperties: true })
for (const name of ['composition','binding','workflow','resource-lock','plan']) {
  ajv.addSchema(JSON.parse(readFileSync(new URL('../schemas/' + name + '/1.0.0.schema.json', import.meta.url))))
}
for (const path of ['composition/1.1.0','workflow/1.1.0','plan/1.1.0','workflow/1.2.0','plan/1.2.0'])
  ajv.addSchema(JSON.parse(readFileSync(new URL('../schemas/' + path + '.schema.json', import.meta.url))))
const format = version => ajv.getSchema('https://example.org/sops/composition/' + version + '#/$defs/port')
const frozenPort = format('1.0.0')
const currentPort = format('1.1.0')
const key = op => JSON.stringify([op.contract, op.operation])
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0
export const catalogDigest = catalog => digest([...catalog].sort((a,b) => compare(key(a),key(b))))

export const compilePlan = (source, deps, file) => compile(source, deps, file, false).bundle

// Compile and list every binding that depends on data. A binding that can
// never succeed is an error since 1.2.0. In frozen versions it is only listed.
// The error names every wrong field. One keeps its own code. Several are
// WRONG_FIELDS at the place that holds them all.
export function compile(source, { catalog, catalogIntegrity, lock, sources }, file, listed = true) {
  const { plan, sourceMap, requires, fail } = project(source, file)
  const { identities } = resolvePackage(lock, sources)
  const strict = !['1.0.0','1.1.0'].includes(plan.schemaVersion)
  // Earlier versions compile the lock from its entry and keep what a strict
  // library says about it. Since 1.2.0 the schemas a plan uses are checked
  // instead, wherever they stand. See `usableSchemas`.
  if (!strict) validator(lock, sources)
  const operations = new Map()
  function checkPayloads(op) {
    for (const payload of [op.input, op.output, ...Object.values(op.errors)]) {
      if (!identities.has(payload.$ref)) throw Error('UNLOCKED_PAYLOAD ' + payload.$ref)
    }
  }
  checkPayloads(plan.provides)
  const port = strict ? currentPort : frozenPort
  for (const op of catalog) {
    if (!port(op) || operations.has(key(op))) throw Error('INVALID_CATALOG')
    checkPayloads(op)
    if (op.effects === 'pure') verifyCheck(op, lock)
    operations.set(key(op), op)
  }
  if (catalogDigest(catalog) !== catalogIntegrity) throw Error('CATALOG_DRIFT')
  // A write names the operation of the same contract that reports its status.
  const statusOf = op => operations.get(key({ contract:op.contract, operation:op.reconcile }))
  for (const op of catalog) {
    if (op.reconcile && !['none','read'].includes(statusOf(op)?.effects)) throw Error('INVALID_RECONCILE ' + op.operation)
  }
  for (const [slot, op] of Object.entries(requires)) {
    if (!operations.has(key(op))) throw Error('UNRESOLVED_OPERATION ' + slot)
  }
  for (const node of plan.nodes) {
    for (const payload of [node.wait?.reply, node.aggregate?.state]) {
      if (payload && !identities.has(payload.$ref)) throw Error('UNLOCKED_PAYLOAD ' + payload.$ref)
    }
    for (const call of calls(node)) {
      call.operation = operations.get(key(call.operation))
      if (call.operation.reconcile) call.reconcile = statusOf(call.operation)
    }
    if (node.map && node.map.item.$ref !== node.operation.input.$ref) throw Error('ITEM_MISMATCH')
  }
  plan.catalogIntegrity = catalogIntegrity
  plan.lock = structuredClone(lock)
  plan.lock.resources.sort((a,b) => compare(a.alias,b.alias))
  const result = ordered({ plan, sourceMap, revision: digest(plan) })
  const valid = ajv.getSchema('https://example.org/sops/plan/' + plan.schemaVersion)
  if (!valid(result)) throw Error(ajv.errorsText(valid.errors))
  if (strict) usableSchemas(result.plan, sources)
  const diagnostics = strict || listed ? checkBindings(result.plan, { lock, sources }).findings : []
  // A word that is no keyword restricts nothing. It is listed, each at its
  // place in the lock, after the findings of the bindings.
  if (strict) for (const location of unknownWords(result.plan, sources)) diagnostics.push({ status: 'runtime', location, code: 'UNKNOWN_KEYWORD' })
  const wrong = strict ? diagnostics.filter(d => d.status === 'incompatible') : []
  if (wrong.length) fail(wrong.length > 1 ? 'WRONG_FIELDS' : wrong[0].code, holder(wrong.map(d => d.location)), undefined, wrong)
  return { bundle:result, diagnostics }
}

// Resolve a verified occurrence without expanding the source map per item.
export function occurrencePointer({ plan, sourceMap }, { step, itemPath }) {
  const node = plan.nodes.find(n => n.id === step)
  const indexed = node?.parallel || node?.map || node?.loop
  if (!node || !Array.isArray(itemPath) || itemPath.length !== (indexed ? 1 : 0) ||
      (indexed && (!Number.isSafeInteger(itemPath[0]) || itemPath[0] < 0 ||
        itemPath[0] >= (node.loop?.maxIterations ?? Number.MAX_SAFE_INTEGER)))) throw Error('INVALID_PATH')
  const base = sourceMap[step].pointer
  if (!node.parallel) return base
  const branch = Object.keys(node.parallel).sort()[itemPath[0]]
  if (!branch) throw Error('INVALID_PATH')
  return base + '/parallel/' + branch
}
