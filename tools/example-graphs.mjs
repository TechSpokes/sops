import { readFileSync } from 'node:fs'
import { LineCounter, parseDocument } from 'yaml'
import { readWorkflow, workflowGraph } from './workflow.mjs'

// Keep raw filenames and source text out of Mermaid. Link from Markdown instead.
function source(file) {
  const lineCounter = new LineCounter()
  const text = readFileSync(new URL('../examples/' + file, import.meta.url), 'utf8')
  const doc = parseDocument(text, { lineCounter })
  if (doc.errors.length) throw doc.errors[0]
  function link(path) {
    const parent = doc.getIn(path.slice(0, -1), true)
    const { key } = parent.items.find(pair => pair.key.value === path.at(-1))
    return '../examples/' + file + '#L' + lineCounter.linePos(key.range[0]).line
  }
  return { data: doc.toJS(), link, text }
}

export const advanced = () => compiled('workflows/advanced.yaml')
export const support = () => compiled('support/workflow.yaml')

function compiled(file) {
  const { text, link } = source(file)
  const graph = workflowGraph(readWorkflow(text))
  const links = Object.fromEntries(Object.keys(graph.steps).map(k => [k, link(['steps', k])]))
  return { graph, links }
}

export function review() {
  const { data: graph, link } = source('graphs/review.json')
  const links = Object.fromEntries(Object.keys(graph.steps).map(k => [k, link(['steps', k])]))
  return { graph, links }
}

function camel(text) {
  return text.replace(/^[A-Z]/, c => c.toLowerCase()).replace(/_([a-zA-Z])/g, (_, c) => c.toUpperCase())
}

// Fixture adapter for the draft's single-call tree. A callee's successful
// termination returns to its caller's next step. Do not invent output reads.
export function coffee() {
  const { data, link } = source('coffee-shop.sops')
  const steps = Object.create(null)
  const links = Object.create(null)
  const id = (actor, step) => camel(actor) + 'Step' + camel(step).replace(/^./, c => c.toUpperCase())
  function expand([actor, action, context], resume) {
    const owner = data.concepts[actor]
    const entry = owner?._actions?.[action]?._step
    if (!entry || entry[0] !== 'self' || context !== '$') throw Error('UNSUPPORTED_ENTRY')
    for (const [key, body] of Object.entries(owner._steps)) {
      const name = id(actor, key)
      if (Object.hasOwn(steps, name)) throw Error('REUSED_STEP ' + name)
      links[name] = link(['concepts', actor, '_steps', key])
      const step = steps[name] = { actor: owner.name, exits: [] }
      const edge = (target, label, produces) => step.exits.push({ target, label, produces })
      if (body._terminate) {
        const failed = body._terminate._status === 'error'
        step.label = failed ? 'Payment failed' : resume ? 'Return' : 'Complete'
        if (!failed && resume) edge(resume, 'return', true)
        else step.terminal = true
        continue
      }
      const op = body._operation
      const [callee, method, input] = op._call
      const target = data.concepts[callee]?._actions?.[method]
      if (!target || input !== '$') throw Error('UNSUPPORTED_CALL')
      step.label = method.replaceAll('_',' ')
      step.port = camel(callee)
      step.binding = { from: '/input' }
      const next = id(actor, op._on_success ?? op._next)
      if (target._step) edge(expand(op._call, next), 'call', false)
      else edge(next, 'success', true)
      const failure = op._on_error ?? op._on_failure
      if (failure) edge(id(actor, failure), 'error', false)
    }
    return id(actor, entry[1])
  }
  const start = expand(data.paths['/coffee_shop'].order._call)
  return { graph: { start, steps }, links }
}
