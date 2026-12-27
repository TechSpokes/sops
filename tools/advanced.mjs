// Offline S9 reference. A trusted host commits observations, never this fold.
import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { readBinding } from './bindings.mjs'
import { flattenOne, reduceOrdered } from './aggregate.mjs'
import { resolve } from './offline-resources.mjs'
import { replayHistory } from './history.mjs'
import { digest } from './plan.mjs'

const hash = bytes => 'sha256-' + createHash('sha256').update(bytes).digest('hex')
const signalValid = new Ajv({ ownProperties:true }).compile(
  JSON.parse(readFileSync(new URL('../schemas/signal/1.0.0.schema.json', import.meta.url))))
const nonempty = s => typeof s === 'string' && s.length > 0
const evaluationErrors = new Set(['MISSING_VALUE','EXPECTED_BOOLEAN','EXPECTED_ARRAY','EXPECTED_LIST',
  'EXPECTED_LISTS','INVALID_STATE','INVALID_CORRELATION','INVALID_BINDING_RESULT'])
function boolean(value) {
  if (typeof value !== 'boolean') throw Error('EXPECTED_BOOLEAN')
  return value
}

// Validate authenticated observations before append. Replay uses the recorded
// actor and permission, never a live authorization lookup.
export function checkSignal(request, signal, authorize) {
  const edge = signalEdge(request, signal)
  if (edge === 'approved' || edge === 'rejected') {
    if (authorize?.(signal.actor, request.approval.permission, request.subject, request.effect) !== true)
      throw Error('DENIED')
  }
  return edge
}

function signalEdge(request, signal) {
  const { wait, approval, effect, subject, correlation } = request
  if (!signalValid(signal) || signal.request !== effect) throw Error('WRONG_SIGNAL')
  if (signal.kind === 'timeout') {
    if (signal.elapsedMs < (wait ?? approval).timeoutMs) throw Error('EARLY_TIMEOUT')
    return 'timeout'
  }
  if (signal.elapsedMs >= (wait ?? approval).timeoutMs) throw Error('LATE_SIGNAL')
  if (wait) {
    if (signal.kind !== 'reply' || signal.source !== wait.source || signal.type !== wait.type ||
        correlation !== signal.correlation || !Object.hasOwn(signal,'value')) throw Error('UNMATCHED_REPLY')
    return 'received'
  }
  if (!['approved','rejected'].includes(signal.kind) || signal.subject !== subject ||
      !nonempty(signal.actor) || signal.permission !== approval.permission) throw Error('WRONG_DECISION')
  return signal.kind
}

// The portable form of a transition holds one digest over all reads.
export const recordedTransition = ({ step, itemPath, edge, reads }) =>
  ({ step, itemPath, edge, reads:digest(reads.map(r => [r.pointer,r.digest])) })

// Every 1.0.0 form is also a 1.1.0 form with the same meaning.
export function advancedReplay({ plan, revision }, sources) {
  if (!['1.0.0','1.1.0'].includes(plan.schemaVersion) || digest(plan) !== revision) throw Error('WRONG_PLAN')
  plan = structuredClone(plan)
  const schemas = new Ajv({ ownProperties:true }).addKeyword('$anchor')
  for (const resource of resolve(plan.lock, sources).values()) schemas.addSchema(resource)
  function checked(ref, value, code = 'INVALID_PAYLOAD') {
    if (!ref || !schemas.validate(ref.$ref, value)) throw Error(code)
    return value
  }
  const nodes = new Map(plan.nodes.map(n => [n.id,n]))

  // `observe` receives each edge the workflow takes, in order. The second
  // argument tells a recorder that it may still append this transition.
  return function replay(history, admission, payloads, observe = () => {}) {
    if (history.revision !== revision) throw Error('WRONG_PLAN')
    const state = replayHistory(history, admission, plan)
    function load(key) {
      const bytes = payloads.get(key)
      if (!bytes || hash(bytes) !== key) throw Error('PAYLOAD_DRIFT')
      return JSON.parse(new TextDecoder('utf-8',{ fatal:true }).decode(bytes))
    }
    const input = checked(plan.provides.input, load(history.input))
    const steps = Object.create(null)
    let reads = []
    const onRead = (pointer, value) => reads.push({ pointer, value })
    const bind = b => readBinding(b, { input, steps }, undefined, onRead)
    let cursor = 0
    const peek = () => history.events[cursor]
    // Recording may start and stop anywhere, but it has no gaps.
    let recording = 'none'
    function leave(step, itemPath, edge) {
      const entry = { step, itemPath, edge, reads:reads.map(r => ({ ...r, digest:digest(r.value) })) }
      reads = []
      const event = peek()
      if (event?.kind === 'transition') {
        const { sequence, kind, ...recorded } = event
        if (recording === 'ended' || !isDeepStrictEqual(recorded,recordedTransition(entry)))
          throw Error('TRANSITION_MISMATCH')
        recording = 'active'
        cursor++
      } else if (event && recording === 'active') recording = 'ended'
      observe(entry, !event && recording !== 'ended')
    }
    const cancelled = () => ({ status:state.terminal ? 'cancelled' : 'cancelling', ready:[] })
    const seen = new Set()

    // Consume this frozen batch in journal order, including a possible
    // interrupted attempt and its fence. No unclaimed result enters a join.
    function batch(node, members, policy) {
      const collect = policy?.join === 'collect'
      const limit = policy?.maxConcurrency ?? 1
      const rows = new Map()
      for (const member of members) {
        const { itemPath, operation } = member
        if (operation) checked(operation.input, member.input, 'INVALID_BINDING_RESULT')
        const effect = digest([history.execution, revision, node.id, itemPath])
        rows.set(effect, { request:{ ...member, effect, step:node.id }, ordinal:rows.size, phase:'pending' })
      }
      const ordered = [...rows.values()]
      let next = 0
      let active = 0
      let remaining = rows.size
      let failure
      let cancelling = false
      for (;;) {
        const event = peek()
        if (event?.kind === 'cancelRequested') {
          cancelling = true
          cursor++
          continue
        }
        // S8 checks delivery identity. Still verify the bytes and contracts
        // of late confirmations, without authorizing another workflow step.
        if (cancelling && (!event || !active)) return cancelled()
        if (!remaining || (failure && !active)) break
        if (event?.kind === 'transition') throw Error('TRANSITION_MISMATCH')
        if (!event) {
          const ready = []
          const outstanding = []
          for (const row of rows.values()) {
            if (row.phase === 'pending') {
              if (!failure && ready.length + active < limit) ready.push(row.request)
            } else if (row.phase !== 'done') outstanding.push(row.request)
          }
          return { status:'pending', ready, outstanding }
        }
        const d = event.delivery
        const row = rows.get(d?.effect)
        if (!row || d.step !== node.id || !isDeepStrictEqual(d.itemPath,row.request.itemPath))
          throw Error('UNEXPECTED_OCCURRENCE')
        cursor++
        if (event.kind === 'claimed') {
          if (failure || active >= limit || row.phase !== 'pending' ||
              ordered[next] !== row) throw Error('INVALID_CLAIM')
          do { next++ } while (next < ordered.length && ordered[next].phase !== 'pending')
          row.phase = 'claimed'
          active++
          continue
        }
        if (event.kind === 'uncertain') continue
        if (event.kind === 'fencedNotStarted') {
          next = Math.min(next,row.ordinal)
          row.phase = 'pending'
          active--
          continue
        }
        const value = load(event.payload)
        const { operation } = row.request
        if (event.kind === 'failed') {
          if (event.classification !== 'declared') {
            if (!failure?.fault) failure = { fault:event.classification, code:event.code }
          } else {
            if (!operation || !Object.hasOwn(operation.errors, event.code)) throw Error('UNKNOWN_ERROR')
            checked(operation.errors[event.code], value)
            if (!collect) failure ??= { edge:'error' }
            row.value = { kind:'error', code:event.code, value }
          }
        } else if (operation) {
          checked(operation.output, value)
          row.value = collect ? { kind:'success', value } : value
        } else {
          const edge = signalEdge(row.request, value)
          const identity = JSON.stringify([node.wait?.source ?? null,value.id])
          if (seen.has(identity)) throw Error('DUPLICATE_SIGNAL')
          seen.add(identity)
          const output = edge === 'received' ? checked(node.wait.reply,value.value) :
            edge === 'approved' ? value : undefined
          return cancelling ? cancelled() : { edge, output }
        }
        row.phase = 'done'
        active--
        remaining--
      }
      if (failure) return failure
      const values = Array.from(rows.values(), r => r.value)
      const output = node.parallel ? Object.fromEntries(members.map((m,i) => [m.branch,values[i]])) :
        node.map ? values : values[0]
      return { edge:'success', output }
    }

    function evaluate(node) {
      if (node.decide) return { edge:boolean(bind(node.decide)) ? 'then' : 'else' }
      if (node.wait) {
        const correlation = bind(node.wait.correlation)
        if (!nonempty(correlation)) throw Error('INVALID_CORRELATION')
        return batch(node,[{ itemPath:[], wait:node.wait, correlation }])
      }
      if (node.approval) {
        const subject = digest(bind(node.approval.subject))
        return batch(node,[{ itemPath:[], approval:node.approval, subject }])
      }
      if (node.parallel) {
        const members = Object.keys(node.parallel).sort().map((branch,i) => {
          const { input, operation, slot } = node.parallel[branch]
          return { branch, itemPath:[i], operation, slot, input:bind(input) }
        })
        return batch(node,members,node)
      }
      const value = bind(node.input)
      if (node.aggregate) {
        const a = node.aggregate
        return { edge:'success', output:a === 'flattenOne' ? flattenOne(value) :
          reduceOrdered(value, bind(a.seed), (state,item,index) => readBinding(a.combine,{state,item,index}),
            value => schemas.validate(a.state.$ref,value)) }
      }
      const call = (input,itemPath) => ({ input, itemPath, slot:node.slot, operation:node.operation })
      if (node.map) {
        if (!Array.isArray(value)) throw Error('EXPECTED_ARRAY')
        return batch(node,value.map((item,i) => call(item,[i])),node.map)
      }
      if (node.loop) {
        let state = checked(node.operation.input,value,'INVALID_BINDING_RESULT')
        for (let index=0; ; index++) {
          const itemPath = [index]
          if (boolean(readBinding(node.loop.done,{state,index},undefined,onRead)))
            return { edge:'success', output:state, itemPath }
          if (index === node.loop.maxIterations) return { edge:'exhausted', output:state, itemPath }
          leave(node.id,itemPath,'repeat')
          const result = batch(node,[call(state,itemPath)])
          if (result.edge !== 'success') return { ...result, itemPath }
          state = result.output
        }
      }
      return batch(node,[call(value,[])])
    }

    function finish(step, itemPath, kind, value) {
      leave(step,itemPath,kind)
      if (peek() && (peek().kind !== kind || !isDeepStrictEqual(load(peek().payload),value)))
        throw Error('WRONG_TERMINAL')
      return { status:kind, value, ready:[] }
    }
    let id = plan.start
    const visited = new Set()
    while (id) {
      if (visited.has(id)) throw Error('CYCLE_UNSUPPORTED')
      visited.add(id)
      if (peek()?.kind === 'cancelRequested') return cancelled()
      const node = nodes.get(id)
      if (!node) throw Error('UNKNOWN_TARGET')
      let result
      try {
        if (node.return) return finish(id,[],'returned',checked(plan.provides.output, bind(node.return),'INVALID_BINDING_RESULT'))
        if (node.fail) return finish(id,[],'terminated',{ code:node.fail,
          value:checked(plan.provides.errors[node.fail],bind(node.payload),'INVALID_BINDING_RESULT') })
        result = evaluate(node)
      } catch (error) {
        // A bad downstream binding cannot erase an already verified receipt.
        const code = error.code ?? error.message
        if (!evaluationErrors.has(code)) throw error
        return finish(id,[],'terminated',{ fault:'evaluation', step:id, code })
      }
      if (result.status) return structuredClone(result)
      const { itemPath = [] } = result
      if (result.fault) return finish(id,itemPath,'terminated',{ fault:result.fault, code:result.code })
      if (result.output !== undefined) steps[id] = { output:result.output }
      leave(id,itemPath,result.edge)
      id = node[result.edge]
    }
    throw Error('MISSING_EDGE')
  }
}
