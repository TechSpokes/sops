// Drive a workflow with scripted answers. Shared by the test runner and the
// explorer. See docs/testing.md.
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import Ajv from 'ajv/dist/2020.js'
import { isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml'
import { fixture } from './advanced-example.mjs'
import { childOutcome } from './children.mjs'
import { usableSchemas } from './locked-schemas.mjs'
import { compilePlan, digest } from './plan.mjs'
import { loadDependencies } from './plan-example.mjs'
import { afterAnswer, afterNotStarted, settlement } from './reconcile.mjs'
import { calls } from './step-shape.mjs'
import { trace } from './trace.mjs'
import { exact } from './value.mjs'

// The turns of one run. Each claim and each answer takes one.
export const TURN_LIMIT = 10000
// Longest chain of workflows that call each other, as in a package.
const WORKFLOW_DEPTH = 8
const valid = new Ajv({ ownProperties: true }).compile(
  JSON.parse(readFileSync(new URL('../schemas/script/1.0.0.schema.json', import.meta.url))))

// The data of a script as it is written in a file. A script is plain data
// like a workflow, so what makes a document more than that is refused with
// the codes of the workflow reader, followed by the line and the column.
// A number may have a fraction, because an answer may hold one.
export function parseScript(source) {
  const lineCounter = new LineCounter()
  const tree = parseDocument(source, { lineCounter, uniqueKeys: true, logLevel: 'silent' })
  if (tree.errors.length || tree.warnings.length) throw Error('INVALID_SCRIPT ' + (tree.errors[0] ?? tree.warnings[0]).message)
  function reject(code, node) {
    const { line, col } = lineCounter.linePos(node?.range[0] ?? 0)
    throw Error(code + ' ' + line + ':' + col)
  }
  if (tree.directives.yaml.version !== '1.2') reject('UNSUPPORTED_YAML')
  function inspect(node) {
    if (!node) return
    if (isAlias(node) || node.tag || node.anchor) reject('UNSUPPORTED_YAML', node)
    if (isMap(node)) {
      for (const { key, value } of node.items) {
        if (!isScalar(key) || typeof key.value !== 'string' || key.tag || key.anchor) reject('INVALID_KEY', key)
        inspect(value)
      }
    } else if (isSeq(node)) {
      for (const item of node.items) inspect(item)
    } else if (typeof node.value === 'number' &&
      (!Number.isFinite(node.value) || (Number.isInteger(node.value) && !Number.isSafeInteger(node.value) && !exact(node.source))))
      reject('INVALID_NUMBER', node)
  }
  inspect(tree.contents)
  return tree.toJS()
}

// Paths in a script are relative to the script file.
export const readScript = url => prepareScript(parseScript(readFileSync(url, 'utf8')), url)

// Compile the workflows that a script document names. `read` gives the text
// of a workflow by its path in the script.
export function prepareScript(script, url, read = path => readFileSync(new URL(path, url), 'utf8')) {
  if (!valid(script)) throw Error('INVALID_SCRIPT ' + valid.errors[0].instancePath + ' ' + valid.errors[0].message)
  const deps = loadDependencies(new URL(script.dependencies + '/', url))
  const compiled = path => compilePlan(read(path), deps, path)
  const workflow = { bundle: compiled(script.workflow), sources: deps.sources,
    workflows: listed((script.workflows ?? []).map(path => [path, { bundle: compiled(path), sources: deps.sources }])) }
  checkTree(workflow)
  return { script, ...workflow }
}

const provided = ({ contract, operation }) => JSON.stringify([contract, operation])

// The listed workflows by the operation each provides. A listed workflow
// answers every call of that operation, as if a deployment had bound the
// slot to it. See docs/children.md.
function listed(entries) {
  const workflows = new Map()
  const paths = new Map()
  for (const [path, workflow] of entries) {
    const key = provided(workflow.bundle.plan.provides)
    if (workflows.has(key)) throw Error('AMBIGUOUS_WORKFLOW ' + paths.get(key) + ' ' + path)
    workflows.set(key, Object.assign(workflow, { workflows, path }))
    paths.set(key, path)
  }
  return workflows
}

// The workflow that answers each slot, by the name of the slot.
export const bound = ({ bundle, workflows }) => new Map(bundle.plan.nodes.flatMap(calls).flatMap(({ slot, operation }) => {
  const child = workflows?.get(provided(operation))
  return child ? [[slot, child]] : []
}))

// Every listed workflow is called, provides what the slot requires, and no
// chain of calls returns to a workflow or is longer than a package allows.
export function checkTree(root) {
  const used = new Set()
  const open = new Set()
  function depth(workflow) {
    if (open.has(workflow)) throw Error('CYCLE ' + workflow.path)
    open.add(workflow)
    let deepest = 0
    for (const [slot, child] of bound(workflow)) {
      const { operation } = workflow.bundle.plan.nodes.flatMap(calls).find(call => call.slot === slot)
      if (!isDeepStrictEqual(child.bundle.plan.provides, operation)) throw Error('WRONG_PORT ' + child.path)
      used.add(child)
      deepest = Math.max(deepest, depth(child))
    }
    open.delete(workflow)
    return deepest + 1
  }
  if (depth(root) > WORKFLOW_DEPTH) throw Error('WORKFLOW_DEPTH')
  for (const child of root.workflows.values()) if (!used.has(child)) throw Error('UNUSED_WORKFLOW ' + child.path)
}

// `step`, or `step/2` for a map item or loop iteration, or `step/branch`.
export function occurrence(node, itemPath) {
  if (!itemPath.length) return node.id
  return node.id + '/' + (node.parallel ? Object.keys(node.parallel).sort()[itemPath[0]] : itemPath[0])
}

// The entry for one occurrence, or else the entry for the whole step, with
// its key.
export const entryFor = (table, name) => [name, name.split('/')[0]].filter(key => Object.hasOwn(table, key))
  .map(key => [key, table[key]]).find(([, value]) => value !== undefined) ?? []
export const lookup = (table, name) => entryFor(table, name)[1]

// Name what went wrong inside a called workflow after the call, so that
// `UNANSWERED notify` becomes `UNANSWERED review.notify`. `UNCERTAIN` names
// every open call, and each name gets the call.
export function inside(name, run) {
  try {
    return run()
  } catch (error) {
    const [code, step, ...detail] = error.message.split(' ')
    if (!/^[A-Z][A-Z_]+$/.test(code)) throw error
    const rest = code === 'UNCERTAIN' ? detail.map(other => name + '.' + other) : detail
    throw Error([code, step ? name + '.' + step : name, ...rest].join(' '))
  }
}

function signalFor(request, { kind, value }) {
  if (kind === 'timeout') return (request.wait ?? request.approval) && { kind, elapsedMs: (request.wait ?? request.approval).timeoutMs }
  if (kind === 'reply') return request.wait &&
    { kind, value, source: request.wait.source, type: request.wait.type, correlation: request.correlation }
  return request.approval && { kind, actor: 'script', permission: request.approval.permission, subject: request.subject }
}

// Settle a call whose complete answer cannot be used, by the rule of
// "What an answer proves" in docs/engine.md. The script gives the answer, and
// for a write with a status operation also the report of that operation.
function refuse(host, bundle, sources, { request, delivery }, { unusable, report }) {
  if (['1.0.0', '1.1.0'].includes(bundle.plan.schemaVersion)) throw Error('UNSUPPORTED_VERSION')
  const { operation, reconcile } = request
  const schemas = usableSchemas(bundle.plan, sources)
  const valid = ({ $ref }, value) => schemas.validate($ref, value)
  const success = Object.hasOwn(unusable, 'ok')
  const { code, value } = unusable.error ?? {}
  if (success ? valid(operation.output, unusable.ok) : Object.hasOwn(operation.errors, code) && valid(operation.errors[code], value))
    throw Error('USABLE')
  const { events: [event], then } = afterAnswer({ effects: operation.effects, reconcile: Boolean(reconcile) },
    success ? 'invalidOutput' : 'invalidError')
  if ((then === 'reconcile') !== (report !== undefined)) throw Error(report ? 'UNEXPECTED_REPORT' : 'MISSING_REPORT')
  if (then === 'fault') return host.settle(delivery, {}, { classification: event.classification, code: event.code })
  const { kind, value: payload, evidence, ...failure } = settlement(request, report, valid) ?? {}
  host.append({ ...event, delivery })
  // A script has no retry policy, so an attempt that never started is the last.
  if (kind === 'fencedNotStarted') {
    const { kind: failed, ...exhausted } = afterNotStarted(undefined, { attempt: delivery.attempt, elapsedMs: 0 })
    host.settle(delivery, evidence, exhausted, evidence)
  } else if (kind) host.settle(delivery, payload, kind === 'failed' ? failure : undefined, evidence)
}

// `respond` gives the answer for an occurrence, and also gets the workflow
// that answers it, if one does. `choose` picks an open call to settle by its
// place in the list, or -1 to claim the next member first. A run that has
// not ended after `turns` claims and answers is over the limit.
export function drive({ bundle, sources, workflows }, input, respond, choose, turns = TURN_LIMIT) {
  const nodes = new Map(bundle.plan.nodes.map(node => [node.id, node]))
  const children = bound({ bundle, workflows })
  // A call to a workflow and the evidence of a status report need the 1.1.0
  // history, which the host uses once it is told which slots are workflows.
  const current = !['1.0.0', '1.1.0'].includes(bundle.plan.schemaVersion)
  const host = fixture(input, bundle, digest('scripted run'), { sources, ...((children.size || current) && { children: new Set(children.keys()) }) })
  const open = []
  for (let count = 0; ; count++) {
    const { status, value, ready } = host.read()
    if (status !== 'pending') {
      const entries = trace(host.fold, host.history, host.admission, host.payloads)
      return { status, value, step: entries.at(-1).step, entries }
    }
    if (!ready.length && !open.length) {
      // A status report of `unknown` settles nothing, so the run cannot end.
      const { outstanding = [] } = host.read()
      throw Error(outstanding.length ? 'UNCERTAIN ' + outstanding.map(({ step, itemPath }) => occurrence(nodes.get(step), itemPath)).join(' ') : 'STUCK')
    }
    if (count === turns) throw Error('RUN_LIMIT')
    const choice = ready.length && !open.length ? -1 : choose(open.map(call => call.name), ready.length > 0)
    if (choice < 0) {
      const [request] = ready
      open.push({ request, name: occurrence(nodes.get(request.step), request.itemPath), delivery: host.claim(request) })
      continue
    }
    const [{ request, name, delivery }] = open.splice(choice, 1)
    const answer = respond(name, request, children.get(request.slot))
    if (!answer) throw Error('UNANSWERED ' + name)
    try {
      // The end of the workflow that answers this call.
      if (answer.ending) {
        const { value, failure } = childOutcome(answer.ending)
        host.settle(delivery, value, failure)
      } else if (answer.answers) throw Error('NO_WORKFLOW')
      else if (answer.signal) {
        const fields = signalFor(request, answer.signal)
        if (!fields) throw Error('WRONG_SIGNAL')
        host.settle(delivery, { request: request.effect, id: name, elapsedMs: 0, ...fields })
      } else if (request.wait || request.approval) throw Error('EXPECTED_SIGNAL')
      else if (answer.unusable) refuse(host, bundle, sources, { request, delivery }, answer)
      else if (answer.error) host.settle(delivery, answer.error.value, { classification: 'declared', code: answer.error.code })
      else if (answer.fault) host.settle(delivery, {}, { classification: 'permanent', code: 'SCRIPTED', ...answer.fault })
      else host.settle(delivery, answer.ok)
    } catch (error) {
      throw Error('INVALID_ANSWER ' + name + ' ' + error.message)
    }
  }
}
