// The schemas of everything a step can read. See docs/outcomes.md.
import { flow, produced } from './bindings.mjs'
import { record, union } from './compatibility.mjs'

const one = value => ({ type: 'string', const: value })
const text = { type: 'string' }
const count = { type: 'integer' }
const classification = { type: 'string', enum: ['refused', 'invalidOutput', 'transient', 'permanent'] }
const list = items => ({ type: 'array', items })
const digest = { type: 'string', pattern: '^sha256-[a-f0-9]{64}$' }

// A recorded decision. The reply form of a signal is unwrapped to its value.
const decision = (kind, permission) => record({ id: text, request: digest,
  kind: one(kind), elapsedMs: count, actor: text, permission: one(permission), subject: digest })

const failures = operation => Object.entries(operation.errors)
const slots = operation => [record({ kind: one('success'), value: operation.output }),
  ...failures(operation).map(([code, value]) => record({ kind: one('error'), code: one(code), value }))]
const progress = operation => union([...slots(operation), record({ kind: one('notStarted') }),
  record({ kind: one('fault'), classification, code: text })])

// Arrange member schemas the way the step arranges member values.
function arranged(node, member) {
  if (node.map) return list(member(node.operation))
  return record(Object.fromEntries(Object.entries(node.parallel).map(([key, { operation }]) => [key, member(operation)])))
}

// What a loop reports when it ends early.
const lastState = ({ operation }) => union([operation.input, operation.output])
const reached = node => ({ state: lastState(node), iterations: count })

// The data of each edge that has any.
function edgeValue(node, edge) {
  const { operation, map, parallel, loop } = node
  if (map || parallel)
    return arranged(node, (map ?? node).join === 'collect' ? op => union(slots(op)) : op => op.output)
  if (loop) return lastState(node)
  if (operation) return operation.output
  if (edge === 'received') return node.wait.reply
  if (edge === 'approved' || edge === 'rejected') return decision(edge, node.approval.permission)
  if (node.aggregate) return node.aggregate === 'flattenOne' ? list({}) : node.aggregate.state
}

// The possible forms of `/steps/name/outcome` after the node was left by this
// edge. There is none for `error` if the operation declares no error.
function outcomes(node, edge) {
  const { operation, map, parallel, loop } = node
  const as = fields => record({ edge: one(edge), ...fields })
  const joined = (map || parallel) && { value: arranged(node, progress) }
  // A step that puts its result together can also end here without one,
  // because the result would be too large. See "Size of a value".
  if (edge === 'fault') return [as({ classification, code: text, ...joined, ...(loop && { value: record(reached(node)) }) }),
    ...(joined || loop ? [as({ classification: one('permanent'), code: one('VALUE_SIZE') })] : [])]
  if (edge === 'error') {
    const operations = parallel ? Object.values(parallel).map(member => member.operation) : [operation]
    return operations.flatMap(failures).map(([code, error]) => as({ code: one(code),
      ...(joined || { value: loop ? record({ ...reached(node), error }) : error }) }))
  }
  const value = edgeValue(node, edge)
  return [as(value && { value })]
}

// One schema per step for the scope of its bindings: input, steps and entry.
export function stepTypes(plan, graph) {
  const nodes = new Map(plan.nodes.map(node => [node.id, node]))
  const cache = new Map()
  function after(step, { edge }) {
    const key = JSON.stringify([step, edge])
    if (!cache.has(key)) cache.set(key, outcomes(nodes.get(step), edge))
    return cache.get(key)
  }
  return new Map([...flow(graph)].map(([name, { left, entered }]) => {
    const steps = Object.fromEntries([...left].map(([step, exits]) => {
      const forms = [...exits].flatMap(exit => after(step, exit))
      return [step, record({ outcome: union(forms),
        ...(produced(exits) && { output: union(forms.map(form => form.properties.value)) }) })]
    }))
    const entry = entered.flatMap(({ step, exit }) =>
      after(step, exit).map(form => record({ step: one(step), ...form.properties })))
    return [name, record({ input: plan.provides.input, steps: record(steps),
      ...(entered.length && { entry: union(entry) }) })]
  }))
}
