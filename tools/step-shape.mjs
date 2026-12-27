// The bindings and edges of one step. Reads the authored and the compiled
// form, so the reader and every analysis agree on names and order.
import { escape } from './bindings.mjs'

// An edge is named by its pointer inside the step. `produces` marks the edges
// that carry an output.
export function stepShape(step) {
  const bindings = Object.create(null)
  const locals = []
  const exits = []
  const exit = (edge, target, produces = false, label = edge) => exits.push({ edge, label, target, produces })
  const edge = (name, produces) => exit(name, step[name], produces)
  const members = step.parallel ?? {}
  if (step.call || step.slot || step.parallel) {
    if (step.parallel) for (const name of Object.keys(members).sort()) bindings['parallel/' + name + '/input'] = members[name].input
    else bindings.input = step.input
    if (step.loop) {
      locals.push({ field: 'loop/done', binding: step.loop.done, roots: ['state', 'index'] })
      edge('exhausted', true)
    }
    edge('success', true)
    if (step.error) edge('error')
    if (step.fault) edge('fault')
  } else if (step.decide || step.type === 'boolean') {
    bindings.decide = step.decide ?? step.select
    exit('then', step.then ?? step.cases.true)
    exit('else', step.else ?? step.cases.false)
  } else if (step.route || step.select) {
    bindings.route = step.route ?? step.select
    for (const key of Object.keys(step.cases).sort()) exit('cases/' + escape(key), step.cases[key], false, 'case ' + key)
    if (step.else) edge('else')
  } else if (step.wait) {
    bindings['wait/correlation'] = step.wait.correlation
    edge('received', true)
    edge('timeout')
  } else if (step.approval) {
    bindings['approval/subject'] = step.approval.subject
    edge('approved', true)
    edge('rejected')
    edge('timeout')
  } else if (step.aggregate) {
    bindings.input = step.input
    if (step.aggregate !== 'flattenOne') {
      bindings['aggregate/seed'] = step.aggregate.seed
      locals.push({ field: 'aggregate/combine', binding: step.aggregate.combine, roots: ['state', 'item', 'index'] })
    }
    edge('success', true)
  } else bindings[step.fail ? 'payload' : 'return'] = step.return ?? step.payload
  return { bindings, locals, exits, terminal: !exits.length }
}

// The calls of a compiled node and their operations, in position order.
export const calls = node => node.parallel ? Object.keys(node.parallel).sort().map(name => node.parallel[name]) : node.slot ? [node] : []
export const operations = node => calls(node).map(call => call.operation)

export const planGraph = plan => ({ start: plan.start,
  steps: Object.fromEntries(plan.nodes.map(node => [node.id, stepShape(node)])) })
