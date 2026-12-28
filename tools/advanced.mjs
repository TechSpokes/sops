// Offline S9 reference. A trusted host commits observations, never this fold.
import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { escape, readBinding } from './bindings.mjs'
import { flattenOne, reduceOrdered } from './aggregate.mjs'
import { resolve } from './offline-resources.mjs'
import { bounded, shallow } from './levels.mjs'
import { largestValue, size, small, wellFormed } from './size.mjs'
import { readValue } from './value.mjs'
import { usableSchemas } from './locked-schemas.mjs'
import { replayHistory } from './history.mjs'
import { digest } from './plan.mjs'
import { comparePointers, perLock } from './canonical.mjs'
import { evaluateCheck, verifyCheck } from './checks.mjs'
import { proves } from './reconcile.mjs'
import { operations } from './step-shape.mjs'

const hash = bytes => 'sha256-' + createHash('sha256').update(bytes).digest('hex')
const signalValid = new Ajv({ ownProperties:true }).compile(
  JSON.parse(readFileSync(new URL('../schemas/signal/1.0.0.schema.json', import.meta.url))))
const nonempty = s => typeof s === 'string' && s.length > 0
const evaluationErrors = new Set(['MISSING_VALUE','EXPECTED_BOOLEAN','EXPECTED_STRING','EXPECTED_ARRAY','EXPECTED_LIST',
  'EXPECTED_LISTS','INVALID_STATE','INVALID_CORRELATION','INVALID_BUSINESS_KEY','INVALID_BINDING_RESULT','WRONG_FIELDS',
  'VALUE_SIZE'])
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

const prepare = perLock(documents => {
  const schemas = new Ajv({ ownProperties:true, allowUnionTypes:true }).addKeyword('$anchor')
  for (const resource of documents.values()) schemas.addSchema(resource)
  return schemas
})

export const lockedSchemas = (lock, sources) => prepare(lock,resolve(lock,sources))

// Check a value against a locked schema, by the reference used in a contract.
export function payloadValidator(lock, sources) {
  const schemas = lockedSchemas(lock,sources)
  return ({ $ref }, value) => schemas.validate($ref,value)
}

const isBoolean = value => typeof value === 'boolean'
const isString = value => typeof value === 'string'
// Whether an input holds the business key of its operation.
function keyed({ businessKey:pointer }, input) {
  let key
  try {
    key = readBinding({ from:pointer },input)
  } catch {}
  return nonempty(key)
}

// The authored key of one business action. It stays the same in every run.
function businessKey({ businessKey:pointer }, input) {
  const key = readBinding({ from:pointer },input)
  if (!nonempty(key)) throw Error('INVALID_BUSINESS_KEY')
  return key
}

// Every form keeps the meaning it had in the version that introduced it.
// Only the choice between several join failures differs, see `positional`.
export function advancedReplay({ plan, revision }, sources) {
  if (!['1.0.0','1.1.0','1.2.0'].includes(plan.schemaVersion) || digest(plan) !== revision) throw Error('WRONG_PLAN')
  plan = structuredClone(plan)
  const positional = !['1.0.0','1.1.0'].includes(plan.schemaVersion)
  // A 1.2.0 plan runs only with schemas that can be used, see `usableSchemas`.
  const schemas = positional ? usableSchemas(plan,sources) : lockedSchemas(plan.lock,sources)
  function checked(ref, value, code = 'INVALID_PAYLOAD') {
    if (!ref || !schemas.validate(ref.$ref, value)) throw Error(code)
    return value
  }
  const nodes = new Map(plan.nodes.map(n => [n.id,n]))
  for (const operation of plan.nodes.flatMap(operations)) if (operation.effects === 'pure') verifyCheck(operation,plan.lock)
  // Since 1.2.0 a step reads its bindings to the end and names every wrong
  // field, and a result without an edge is a fault of the workflow. Earlier
  // plans keep the first wrong field and the internal error.
  const thorough = positional
  // Since 1.2.0 no value of a run has more bytes than this. A binding does
  // not build a larger one.
  const bound = thorough ? largestValue : undefined

  // `onEdge` receives each edge the workflow takes, in order. `pending` tells a
  // recorder that it may still append this transition. `outcome` is what later
  // steps can read. `onBatch` receives the calls of a step when it begins.
  // `started` then tells whether the record has claimed one of them, and
  // `stopRule` how a recorded failure has stopped the join.
  // A value nested deeper than this tool can follow ends the replay with
  // VALUE_DEPTH. A 1.2.0 plan refuses such a value long before.
  return (history, admission, payloads, options) => bounded(() => replay(history, admission, payloads, options))
  function replay(history, admission, payloads, { onEdge = () => {}, onBatch = () => {} } = {}) {
    // The run keeps its identity when it moves to another plan.
    const inForce = history.events?.findLast(event => event.kind === 'migrated')?.to ?? history.revision
    if (inForce !== revision) throw Error('WRONG_PLAN')
    const state = replayHistory(history, admission, plan)
    function load(key) {
      const bytes = payloads.get(key)
      if (!bytes || hash(bytes) !== key) throw Error('PAYLOAD_DRIFT')
      const text = new TextDecoder('utf-8',{ fatal:true }).decode(bytes)
      if (!positional) return JSON.parse(text)
      // Since 1.2.0 a payload with a number that a double does not hold or
      // with a key twice is no value of a run.
      try {
        return readValue(text)
      } catch {
        throw Error('INVALID_PAYLOAD')
      }
    }
    const input = checked(plan.provides.input, load(history.input))
    const steps = Object.create(null)
    let entry
    let reads = []
    let position = []
    const onRead = (pointer, value) => reads.push({ pointer, value })
    // The wrong fields of the step in hand, each at its place in the document.
    const wrong = []
    const at = field => '/steps/' + id + '/' + field
    const bind = (b, field) => readBinding(b, { input, steps, ...(entry && { entry }) },
      ...(thorough ? [at(field), onRead, wrong, bound] : [undefined, onRead]))
    // Call this when every binding of the step is read. The wrong fields end
    // the run together, in the order of findings. One keeps its own code.
    function settled(value) {
      const findings = wrong.splice(0).sort((a,b) => comparePointers(a.location,b.location) || (a.code < b.code ? -1 : 1))
      if (findings.length) throw Object.assign(Error(findings.length > 1 ? 'WRONG_FIELDS' : findings[0].code), { findings })
      return value
    }
    // A binding with a scope of its own is read and settled alone.
    const local = (b, scope, field, onRead) => thorough ? settled(readBinding(b, scope, at(field), onRead, wrong, bound)) :
      readBinding(b, scope, undefined, onRead)
    // Since 1.2.0 a value that a binding built is checked as a whole before
    // the step goes on, and what is wrong with it joins the wrong fields. The
    // place of a binding is its first key. `checks` are pairs of a code and
    // what must hold. The first that fails is the finding of this value. A
    // value with a wrong field in it has no value and is not checked. A
    // value that is nested too deep is refused before any other check. One
    // that is too large was never built: it is a wrong field of its binding.
    const placeOf = (b, field) => at(field) + '/' + Object.keys(b)[0]
    function whole(value, location, ...checks) {
      if (!thorough || value === undefined) return value
      const code = shallow(value) ? checks.find(([, holds]) => !holds(value))?.[0] :
        checks.some(([code]) => code === 'INVALID_STATE') ? 'INVALID_STATE' : 'INVALID_BINDING_RESULT'
      if (code && !wrong.some(field => field.location === location && field.code === code)) wrong.push({ location, code })
      return value
    }
    const accepted = ref => value => schemas.validate(ref.$ref, value)
    // What a call needs of its input: the schema accepts it, and then its
    // business key is a string that is not empty.
    const sendable = operation => [['INVALID_BINDING_RESULT', accepted(operation.input)],
      ...(operation.businessKey ? [['INVALID_BUSINESS_KEY', input => keyed(operation, input)]] : [])]
    let cursor = 0
    function peek() {
      while (history.events[cursor]?.kind === 'migrated') cursor++
      return history.events[cursor]
    }
    // Recording may start and stop anywhere, but it has no gaps.
    let recording = 'none'
    function leave(step, itemPath, edge, outcome) {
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
      onEdge(entry, { pending:!event && recording !== 'ended', outcome })
    }
    const cancelled = () => ({ status:state.terminal ? 'cancelled' : 'cancelling', ready:[] })
    const seen = new Set()
    // Since 1.2.0 the result that a step puts together from its answers is
    // a value of the run like each of them. It only refers to them, so it is
    // measured part by part and nothing is copied. One that is too large or
    // nested too deep is a fault of the step, and the result is not used.
    function assembled(node, result) {
      if (!thorough) return result
      const code = size(result.value,largestValue) > largestValue ? 'VALUE_SIZE' : shallow(result.value) ? undefined : 'VALUE_DEPTH'
      if (!code) return result
      if (!node.fault) throw Object.assign(Error(code), { assembled:true })
      const { itemPath } = result
      return { edge:'fault', classification:'permanent', code, ...(itemPath && { itemPath }) }
    }

    // Consume this frozen batch in journal order, including a possible
    // interrupted attempt and its fence. No unclaimed result enters a join.
    function batch(node, members, policy) {
      const collect = policy?.join === 'collect'
      const limit = policy?.maxConcurrency ?? 1
      const rows = new Map()
      for (const member of members) {
        const { itemPath, operation } = member
        if (operation) checked(operation.input, member.input, 'INVALID_BINDING_RESULT')
        const effect = digest([history.execution, history.revision, node.id, itemPath])
        const key = operation?.businessKey && { businessKey:businessKey(operation,member.input) }
        // A pure operation is done at once. It is never claimed or delivered.
        const pure = operation?.effects === 'pure'
        rows.set(effect, { request:{ ...member, ...key, effect, step:node.id }, ordinal:rows.size,
          phase:pure ? 'done' : 'pending', slot:pure ?
            { kind:'success', value:checked(operation.output,evaluateCheck(operation,member.input)) } : { kind:'notStarted' } })
      }
      const ordered = [...rows.values()]
      const open = from => {
        while (from < ordered.length && ordered[from].phase !== 'pending') from++
        return from
      }
      onBatch({ step:node.id, join:policy?.join, calls:ordered.map(row => row.request),
        started:() => ordered.some(row => row.attempted),
        stopRule:() => failure && (positional ? 'lowestPosition' : 'firstRecorded') })
      let next = open(0)
      let active = 0
      // A failure stops the join at a position. Members before it still
      // finish, so the lowest failure is found in every completion order.
      let stoppedAt = Infinity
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
        if (!active && (next >= ordered.length || next >= stoppedAt)) break
        if (event?.kind === 'transition') throw Error('TRANSITION_MISMATCH')
        if (!event) {
          const ready = []
          const outstanding = []
          for (const row of rows.values()) {
            if (row.phase === 'pending') {
              if (row.ordinal < stoppedAt && ready.length + active < limit) ready.push(row.request)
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
          if (row.ordinal >= stoppedAt || active >= limit || row.phase !== 'pending' ||
              ordered[next] !== row) throw Error('INVALID_CLAIM')
          row.phase = 'claimed'
          row.attempted = true
          row.uncertain = false
          next = open(next)
          active++
          continue
        }
        if (event.kind === 'uncertain') {
          row.uncertain = true
          continue
        }
        const { operation, reconcile } = row.request
        // A status report settles the call it was asked about. A call to a
        // workflow is settled by looking up the child instead.
        function evidence(value) {
          if (!proves(row.request,{ ...event, value },load(event.evidence),({ $ref },data) => schemas.validate($ref,data)))
            throw Error('INVALID_EVIDENCE')
        }
        if (event.kind === 'fencedNotStarted') {
          if (reconcile && !d.child) evidence()
          next = Math.min(next,row.ordinal)
          row.phase = 'pending'
          active--
          continue
        }
        const value = load(event.payload)
        // The report decides what became of an uncertain write with a status
        // operation, and it alone shows that no attempt is left.
        if (thorough && reconcile && !d.child && !event.evidence &&
            (row.uncertain || (event.kind === 'failed' && event.code === 'RETRY_EXHAUSTED'))) throw Error('INVALID_EVIDENCE')
        if (event.evidence) evidence(value)
        if (event.kind === 'failed') {
          const { code, classification } = event
          const fault = classification !== 'declared'
          if (fault) row.slot = { kind:'fault', classification, code }
          else {
            if (!operation || !Object.hasOwn(operation.errors, code)) throw Error('UNKNOWN_ERROR')
            checked(operation.errors[code], value)
            row.slot = { kind:'error', code, value }
          }
          if (fault || !collect) {
            // In 1.1 the first recorded fault wins, then the first recorded error.
            const wins = positional ? row.ordinal < stoppedAt : fault ? !failure?.classification : !failure
            if (wins) failure = fault ? { edge:'fault', classification, code } : { edge:'error', code, value }
            stoppedAt = positional ? Math.min(stoppedAt,row.ordinal) : 0
          }
        } else if (operation) {
          checked(operation.output, value)
          row.slot = { kind:'success', value }
        } else {
          const edge = signalEdge(row.request, value)
          // A decision is the value of its step.
          if (thorough && (edge === 'approved' || edge === 'rejected') && !(small(value) && wellFormed(value))) throw Error('WRONG_SIGNAL')
          const identity = JSON.stringify([node.wait?.source ?? null,value.id])
          if (seen.has(identity)) throw Error('DUPLICATE_SIGNAL')
          seen.add(identity)
          const output = edge === 'received' ? checked(node.wait.reply,value.value) :
            edge === 'approved' ? value : undefined
          // As for a call, a request that follows at once overtakes the edge.
          return cancelling || peek()?.kind === 'cancelRequested' ? cancelled() :
            { edge, output, value:edge === 'rejected' ? value : output }
        }
        row.phase = 'done'
        active--
      }
      const arrange = values => node.parallel ? Object.fromEntries(members.map((m,i) => [m.branch,values[i]])) :
        node.map ? values : values[0]
      const slots = ordered.map(row => row.slot)
      const joined = node.map || node.parallel
      if (failure) return joined ? assembled(node,{ ...failure, value:arrange(slots) }) : failure
      const output = arrange(collect ? slots : slots.map(slot => slot.value))
      return joined ? assembled(node,{ edge:'success', output, value:output }) : { edge:'success', output, value:output }
    }

    function evaluate(node) {
      if (node.decide) return { edge:boolean(settled(whole(bind(node.decide,'decide'),placeOf(node.decide,'decide'),
        ['EXPECTED_BOOLEAN',isBoolean]))) ? 'then' : 'else' }
      if (node.select) {
        const field = node.type === 'boolean' ? 'decide' : 'route'
        const key = settled(whole(bind(node.select,field),placeOf(node.select,field),
          node.type === 'boolean' ? ['EXPECTED_BOOLEAN',isBoolean] : ['EXPECTED_STRING',isString]))
        if (node.type === 'boolean') return { edge:boolean(key) ? 'then' : 'else', target:node.cases[key] }
        if (typeof key !== 'string') throw Error('EXPECTED_STRING')
        return Object.hasOwn(node.cases,key) ? { edge:'cases/' + escape(key), target:node.cases[key] } : { edge:'else' }
      }
      if (node.wait) {
        const correlation = settled(whole(bind(node.wait.correlation,'wait/correlation'),
          placeOf(node.wait.correlation,'wait/correlation'),['INVALID_CORRELATION',nonempty]))
        if (!nonempty(correlation)) throw Error('INVALID_CORRELATION')
        return batch(node,[{ itemPath:[], wait:node.wait, correlation }])
      }
      if (node.approval) {
        const subject = digest(settled(whole(bind(node.approval.subject,'approval/subject'),
          placeOf(node.approval.subject,'approval/subject'))))
        return batch(node,[{ itemPath:[], approval:node.approval, subject }])
      }
      if (node.parallel) {
        const members = Object.keys(node.parallel).sort().map((branch,i) => {
          const { input, ...call } = node.parallel[branch]
          const field = 'parallel/' + branch + '/input'
          return { branch, itemPath:[i], ...call, input:whole(bind(input,field),placeOf(input,field),...sendable(call.operation)) }
        })
        return batch(node,settled(members),node)
      }
      const value = bind(node.input,'input')
      const here = placeOf(node.input,'input')
      if (node.aggregate) {
        const a = node.aggregate
        if (a === 'flattenOne') whole(value,here,['EXPECTED_LISTS',lists => Array.isArray(lists) && lists.every(Array.isArray)])
        else whole(value,here,['EXPECTED_LIST',Array.isArray])
        const output = a === 'flattenOne' ? flattenOne(settled(value)) :
          reduceOrdered(value, settled(whole(bind(a.seed,'aggregate/seed'),placeOf(a.seed,'aggregate/seed'),['INVALID_STATE',accepted(a.state)])),
            (state,item,index) => settled(whole(local(a.combine,{state,item,index},'aggregate/combine'),
              placeOf(a.combine,'aggregate/combine'),['INVALID_STATE',accepted(a.state)])),
            accepted(a.state))
        return { edge:'success', output, value:output }
      }
      const { slot, operation, reconcile } = node
      // The input of a map is one value: the list of the inputs of its calls.
      if (node.map) whole(value,here,['EXPECTED_ARRAY',Array.isArray],
        ...sendable(operation).map(([code,holds]) => [code,items => items.every(holds)]))
      else whole(value,here,...sendable(operation))
      settled()
      const call = (input,itemPath) => ({ input, itemPath, slot, operation, ...(reconcile && { reconcile }) })
      if (node.map) {
        if (!Array.isArray(value)) throw Error('EXPECTED_ARRAY')
        return batch(node,value.map((item,i) => call(item,[i])),node.map)
      }
      if (node.loop) {
        let state = checked(node.operation.input,value,'INVALID_BINDING_RESULT')
        for (let index=0; ; index++) {
          const itemPath = position = [index]
          if (boolean(settled(whole(local(node.loop.done,{state,index},'loop/done',onRead),placeOf(node.loop.done,'loop/done'),
            ['EXPECTED_BOOLEAN',isBoolean]))))
            return { edge:'success', output:state, value:state, itemPath }
          if (index === node.loop.maxIterations) return { edge:'exhausted', output:state, value:state, itemPath }
          leave(node.id,itemPath,'repeat')
          // A result that becomes the next input is a value of the loop.
          if (index) settled(whole(state,at('loop'),...sendable(operation)))
          const result = batch(node,[call(state,itemPath)])
          if (result.status) return result
          if (result.edge !== 'success') return assembled(node,{ ...result, itemPath, value:{ state, iterations:index,
            ...(result.edge === 'error' && { error:result.value }) } })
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
      position = []
      try {
        const built = (b, field, ref) => checked(ref,settled(whole(bind(b,field),placeOf(b,field),
          ['INVALID_BINDING_RESULT',value => ref !== undefined && accepted(ref)(value)])),'INVALID_BINDING_RESULT')
        if (node.return) return finish(id,[],'returned',built(node.return,'return',plan.provides.output))
        if (node.fail) return finish(id,[],'terminated',{ code:node.fail,
          value:built(node.payload,'payload',plan.provides.errors[node.fail]) })
        result = evaluate(node)
      } catch (error) {
        // A bad downstream binding cannot erase an already verified receipt.
        const code = error.code ?? error.message
        if (!evaluationErrors.has(code) && !error.assembled) throw error
        return finish(id,position,'terminated',{ fault:'evaluation', step:id, code, ...(error.findings && { findings:error.findings }) })
      }
      if (result.status) return structuredClone(result)
      const { itemPath = [], edge, target = node[edge], output, ...data } = result
      if (edge === 'fault' && !target)
        return finish(id,itemPath,'terminated',{ fault:data.classification, code:data.code })
      // The step took no edge, and what it had verified stays on record.
      if (thorough && !target) return finish(id,itemPath,'terminated',{ fault:'evaluation', step:id, code:'MISSING_EDGE' })
      const outcome = { edge, ...data }
      if (outcome.value === undefined) delete outcome.value
      steps[id] = { outcome, ...(output !== undefined && { output }) }
      entry = { step:id, ...outcome }
      leave(id,itemPath,edge,steps[id])
      id = target
    }
    throw Error('MISSING_EDGE')
  }
}
