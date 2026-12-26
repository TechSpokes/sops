import { readWorkflow } from './workflow.mjs'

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
  return { plan, sourceMap }
}
