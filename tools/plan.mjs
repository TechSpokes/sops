import { readWorkflow } from './workflow.mjs'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import Ajv from 'ajv/dist/2020.js'
import { resolvePackage, validator } from './offline-resources.mjs'

// A structural projection. Catalog, behavior and resource lock checks must
// still succeed before a host can admit a plan for execution.
function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])]))
  }
  return value
}

export function projectPlan(source) {
  const doc = readWorkflow(source)
  const nodes = []
  const sourceMap = Object.create(null)
  for (const id of Object.keys(doc.steps).sort()) {
    const { call, actor, ...body } = doc.steps[id]
    sourceMap[id] = { pointer: '/steps/' + id, ...(actor && { actor }) }
    nodes.push(call
      ? { id, slot: call, operation: doc.requires[call], ...body }
      : { id, ...body })
  }
  const plan = ordered({ schemaVersion: '1.0.0', workflow: doc.id, provides: doc.provides,
    start: doc.start, nodes })
  return { plan, sourceMap, requires: doc.requires }
}

const ajv = new Ajv({ ownProperties: true })
for (const name of ['composition','binding','workflow','resource-lock','plan']) {
  ajv.addSchema(JSON.parse(readFileSync(new URL('../schemas/' + name + '/1.0.0.schema.json', import.meta.url))))
}
const valid = ajv.getSchema('https://example.org/sops/plan/1.0.0')
const port = ajv.getSchema('https://example.org/sops/composition/1.0.0#/$defs/port')
const key = op => JSON.stringify([op.contract, op.operation])
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0
const digest = value => 'sha256-' + createHash('sha256').update(JSON.stringify(ordered(value))).digest('hex')
export const catalogDigest = catalog => digest([...catalog].sort((a,b) => compare(key(a),key(b))))

export function compilePlan(source, { catalog, catalogIntegrity, lock, sources }) {
  const { plan, sourceMap, requires } = projectPlan(source)
  const { identities } = resolvePackage(lock, sources)
  validator(lock, sources)
  const operations = new Map()
  function checkPayloads(op) {
    for (const payload of [op.input, op.output, ...Object.values(op.errors)]) {
      if (!identities.has(payload.$ref)) throw Error('UNLOCKED_PAYLOAD ' + payload.$ref)
    }
  }
  checkPayloads(plan.provides)
  for (const op of catalog) {
    if (!port(op) || operations.has(key(op))) throw Error('INVALID_CATALOG')
    checkPayloads(op)
    operations.set(key(op), op)
  }
  if (catalogDigest(catalog) !== catalogIntegrity) throw Error('CATALOG_DRIFT')
  for (const [slot, op] of Object.entries(requires)) {
    if (!operations.has(key(op))) throw Error('UNRESOLVED_OPERATION ' + slot)
  }
  for (const node of plan.nodes) {
    if (!node.slot) continue
    node.operation = operations.get(key(node.operation))
    if (node.map && node.map.item.$ref !== node.operation.input.$ref) throw Error('ITEM_MISMATCH')
  }
  plan.catalogIntegrity = catalogIntegrity
  plan.lock = structuredClone(lock)
  plan.lock.resources.sort((a,b) => compare(a.alias,b.alias))
  const result = ordered({ plan, sourceMap, revision: digest(plan) })
  if (!valid(result)) throw Error(ajv.errorsText(valid.errors))
  return result
}
