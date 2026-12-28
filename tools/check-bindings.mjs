// Check every binding of a compiled plan against what its step expects.
import { escape } from './bindings.mjs'
import { perLock } from './canonical.mjs'
import { byLocation, checker, record, union } from './compatibility.mjs'
import { calls, operations, planGraph } from './step-shape.mjs'
import { stepTypes } from './step-types.mjs'

const list = items => ({ type: 'array', items })
const prepare = perLock(checker)
const boolean = { type: 'boolean' }
const string = { type: 'string' }
// How much an operation can change. A check changes nothing.
const strength = { pure: 0, none: 0, read: 1, write: 2 }

// The caller has verified the locked bytes. Findings name the authored field. `incompatible` can never succeed,
// `runtime` depends on the data. `covered` names routes that never take `else`. For a 1.2.0 plan the list is
// complete and in the order of docs/checking.md, by location. For a 1.0 or 1.1 plan it keeps the form it
// had: a status, a location and a code, in the order the plan is read.
export function checkBindings(plan, { lock, sources }) {
  const graph = planGraph(plan)
  const check = prepare(lock, { lock, sources })
  const exact = !['1.0.0','1.1.0'].includes(plan.schemaVersion)
  const scopes = stepTypes(plan, graph)
  const findings = []
  const covered = []
  const slots = new Map(plan.nodes.flatMap(calls).map(call => [call.slot, call]))
  for (const [slot, call] of slots) findings.push(...checkWrite(check, slot, call))
  // Since 1.2.0 a workflow declares at least the effects of every operation
  // it calls, because a caller retries by what is declared.
  const { effects } = plan.provides
  if (exact) for (const [slot, { operation }] of slots) if (strength[operation.effects] > strength[effects])
    findings.push({ status: 'incompatible', location: '/requires/' + slot, code: 'UNDECLARED_EFFECT', expected: [effects], found: [operation.effects] })
  for (const node of plan.nodes) {
    const base = '/steps/' + node.id + '/'
    const { bindings } = graph.steps[node.id]
    const scope = scopes.get(node.id)
    const report = (status, location, code) => findings.push({ status, location, code })
    function examine(field, target, binding = bindings[field], env = scope) {
      const { diagnostics, findings: listed, output } = check(binding, env, target, base + field, !exact)
      findings.push(...(exact ? listed : diagnostics))
      return output
    }
    const { operation, loop, aggregate } = node
    // The error edge can be left out only if it can never be taken.
    if (operations(node).some(op => Object.keys(op.errors).length) && !node.error && (node.map ?? node).join !== 'collect')
      report('incompatible', '/steps/' + node.id, 'MISSING_ERROR_EDGE')
    if (node.parallel) {
      for (const [name, member] of Object.entries(node.parallel))
        examine('parallel/' + name + '/input', member.operation.input)
    } else if (aggregate) {
      const items = examine('input', aggregate === 'flattenOne' ? list({ type: 'array' }) : { type: 'array' })
      if (aggregate !== 'flattenOne') {
        examine('aggregate/seed', aggregate.state)
        examine('aggregate/combine', aggregate.state, aggregate.combine, combineScope(check, items, aggregate.state))
      }
    } else if (operation) {
      examine('input', node.map ? list(operation.input) : operation.input)
      if (loop) {
        const state = union([operation.input, operation.output])
        examine('loop/done', boolean, loop.done, record({ state, index: { type: 'integer' } }))
        // Each result becomes the next input unless the loop has ended.
        const { status } = check({ from: '/state' }, record({ state: operation.output }), operation.input)
        if (loop.maxIterations > 1 && status !== 'proven') report('runtime', base + 'loop', 'CHECK_STATE')
      }
    } else if (node.wait) examine('wait/correlation', string)
    else if (node.approval) examine('approval/subject', true)
    else if (node.return) examine('return', plan.provides.output)
    else if (node.fail) examine('payload', plan.provides.errors[node.fail])
    else if (Object.hasOwn(bindings, 'route')) {
      const known = check.members(examine('route', string))
      const cases = Object.keys(node.cases)
      if (known) for (const key of cases)
        if (!known.includes(key)) report('incompatible', base + 'cases/' + escape(key), 'UNKNOWN_CASE')
      if (!node.else && !known?.every(key => cases.includes(key)))
        report('incompatible', base + 'route', 'INCOMPLETE_ROUTE')
      if (node.else && known?.every(key => cases.includes(key))) covered.push(node.id)
    } else examine('decide', boolean)
  }
  return { findings: exact ? findings.sort(byLocation) : findings, covered }
}

// What `combine` can read: the state so far, one member of the input and its position.
export const combineScope = (check, input, state) => record({ state, item: check.items(input), index: { type: 'integer' } })

// The innermost place that holds every one of these pointers.
export const holder = pointers => pointers.map(pointer => pointer.split('/')).reduce((a, b) => {
  const differs = a.findIndex((part, i) => part !== b[i])
  return differs < 0 ? a : a.slice(0, differs)
}).join('/')

// A write names its business key and the operation that reports its status.
// Both follow from the contract, so report them once at the slot.
function checkWrite(check, slot, { operation, reconcile }) {
  const at = '/requires/' + slot
  const { businessKey } = operation
  if (!businessKey) return []
  const found = (code, { status }) => status === 'proven' ? [] :
    [{ status, location: at, code: (status === 'runtime' ? 'CHECK_' : 'INVALID_') + code }]
  // A key that can never be read is one mistake. The status operation is
  // compared only with a key that can exist.
  const key = check({ from: businessKey }, operation.input, string)
  return [...found('BUSINESS_KEY', key),
    ...(reconcile && key.status !== 'incompatible' ? found('RECONCILE', check({ object: { key: { from: '/input' + businessKey }, effect: { from: '/effect' }, attempt: { from: '/attempt' } } },
      record({ input: operation.input, effect: string, attempt: { type: 'integer', minimum: 1 } }), reconcile.input)) : [])]
}
