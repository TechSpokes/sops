// Drive a workflow with scripted answers. Shared by the test runner and the
// explorer. See docs/testing.md.
import { readFileSync } from 'node:fs'
import Ajv from 'ajv/dist/2020.js'
import { parseDocument } from 'yaml'
import { fixture } from './advanced-example.mjs'
import { compilePlan, digest } from './plan.mjs'
import { loadDependencies } from './plan-example.mjs'
import { trace } from './trace.mjs'

const STEP_LIMIT = 10000
const valid = new Ajv({ ownProperties: true }).compile(
  JSON.parse(readFileSync(new URL('../schemas/script/1.0.0.schema.json', import.meta.url))))

// Paths in a script are relative to the script file.
export function readScript(url) {
  const tree = parseDocument(readFileSync(url, 'utf8'), { uniqueKeys: true, logLevel: 'silent' })
  if (tree.errors.length || tree.warnings.length) throw Error('INVALID_SCRIPT ' + (tree.errors[0] ?? tree.warnings[0]).message)
  const script = tree.toJS()
  if (!valid(script)) throw Error('INVALID_SCRIPT ' + valid.errors[0].instancePath + ' ' + valid.errors[0].message)
  const file = new URL(script.workflow, url)
  const deps = loadDependencies(new URL(script.dependencies + '/', url))
  return { script, bundle: compilePlan(readFileSync(file, 'utf8'), deps, script.workflow), sources: deps.sources }
}

// `step`, or `step/2` for a map item or loop iteration, or `step/branch`.
export function occurrence(node, itemPath) {
  if (!itemPath.length) return node.id
  return node.id + '/' + (node.parallel ? Object.keys(node.parallel).sort()[itemPath[0]] : itemPath[0])
}

// The entry for one occurrence, or else the entry for the whole step.
export const lookup = (table, name) => [name, name.split('/')[0]].map(key =>
  Object.hasOwn(table, key) ? table[key] : undefined).find(value => value !== undefined)

function signalFor(request, { kind, value }) {
  if (kind === 'timeout') return { kind, elapsedMs: (request.wait ?? request.approval).timeoutMs }
  if (kind === 'reply') return request.wait &&
    { kind, value, source: request.wait.source, type: request.wait.type, correlation: request.correlation }
  return request.approval && { kind, actor: 'script', permission: request.approval.permission, subject: request.subject }
}

// `respond` gives the answer for an occurrence. `choose` picks an open call to
// settle by its place in the list, or -1 to claim the next member first.
export function drive({ bundle, sources }, input, respond, choose) {
  const nodes = new Map(bundle.plan.nodes.map(node => [node.id, node]))
  const host = fixture(input, bundle, digest('scripted run'), { sources })
  const open = []
  for (let count = 0; count < STEP_LIMIT; count++) {
    const { status, value, ready } = host.read()
    if (status !== 'pending') {
      const entries = trace(host.fold, host.history, host.admission, host.payloads)
      return { status, value, step: entries.at(-1).step, entries }
    }
    if (!ready.length && !open.length) throw Error('STUCK')
    const choice = ready.length && !open.length ? -1 : choose(open.map(call => call.name), ready.length > 0)
    if (choice < 0) {
      const [request] = ready
      open.push({ request, name: occurrence(nodes.get(request.step), request.itemPath), delivery: host.claim(request) })
      continue
    }
    const [{ request, name, delivery }] = open.splice(choice, 1)
    const answer = respond(name, request)
    if (!answer) throw Error('UNANSWERED ' + name)
    try {
      if (answer.signal) {
        const fields = signalFor(request, answer.signal)
        if (!fields) throw Error('WRONG_SIGNAL')
        host.settle(delivery, { request: request.effect, id: name, elapsedMs: 0, ...fields })
      } else if (request.wait || request.approval) throw Error('EXPECTED_SIGNAL')
      else if (answer.error) host.settle(delivery, answer.error.value, { classification: 'declared', code: answer.error.code })
      else if (answer.fault) host.settle(delivery, {}, { classification: 'permanent', code: 'SCRIPTED', ...answer.fault })
      else host.settle(delivery, answer.ok)
    } catch (error) {
      throw Error('INVALID_ANSWER ' + name + ' ' + error.message)
    }
  }
  throw Error('RUN_LIMIT')
}
