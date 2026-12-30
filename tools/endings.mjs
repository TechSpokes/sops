// List every way a workflow can end and which calls had completed by then.
import { flow } from './bindings.mjs'
import { operations, planGraph } from './step-shape.mjs'

// What an edge says about the calls of its step. A single declared error
// means the call did not do its work. Everything else is uncertain.
function completed({ map, parallel, loop }, edge) {
  if (edge === 'success') return 'always'
  return edge === 'error' && !map && !parallel && !loop ? 'never' : 'may'
}

// Pure checks are left out, because nothing is called.
const called = node => operations(node).filter(op => op.effects !== 'pure')

export function endings({ plan }) {
  const nodes = new Map(plan.nodes.map(node => [node.id, node]))
  const graph = planGraph(plan)
  const isWrite = id => operations(nodes.get(id)).some(op => op.effects === 'write')
  // Authored order is not kept in a plan. List calls in the order of the flow.
  const known = flow(graph)
  const rank = new Map([...known].map(([id, { seen }]) => [id, seen.size]))
  const calls = [...nodes.keys()].filter(id => called(nodes.get(id)).length).sort((a, b) => rank.get(a) - rank.get(b) || (a < b ? -1 : 1))

  const entries = []
  function report(step, kind, code, own) {
    const { left, seen } = known.get(step)
    const states = (id, exits) => [...exits].map(exit => completed(nodes.get(id), exit.edge))
    const always = calls.filter(id => left.has(id) && states(id, left.get(id)).every(state => state === 'always'))
    const may = calls.filter(id => !always.includes(id) &&
      (id === own || (seen.has(id) && states(id, seen.get(id)).some(state => state !== 'never'))))
    const risky = kind !== 'RETURN' && [...always, ...may].some(isWrite)
    entries.push({ step, kind, ...(code && { code }), always, may, ...(risky && { mark: 'FAIL_AFTER_WRITE' }) })
  }
  for (const node of plan.nodes) {
    if (node.return) report(node.id, 'RETURN')
    if (node.fail) report(node.id, 'FAIL', node.fail)
  }
  // Without a fault edge, a provider fault ends the run right here.
  for (const node of plan.nodes) {
    if (!called(node).length || node.fault) continue
    report(node.id, 'FAULT', undefined, node.id)
    if (!entries.at(-1).mark) entries.pop()
  }
  return entries
}

export function renderEndings(entries) {
  const list = names => names.join(', ') || 'nothing'
  return entries.map(({ step, kind, code, always, may, mark }) =>
    [step, kind + (code ? ' ' + code : ''), 'always: ' + list(always), 'may: ' + list(may), ...(mark ? [mark] : [])].join('   ') + '\n').join('')
}
