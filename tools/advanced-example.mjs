import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { compilePlan, digest } from './plan.mjs'
import { planExample } from './plan-example.mjs'
import { advancedReplay, checkSignal } from './advanced.mjs'
import { bounded } from './levels.mjs'
import { readWorkflow } from './workflow.mjs'
import { appendReceipt, childExecution } from './history.mjs'
import { pendingTransitions, renderTrace, trace } from './trace.mjs'

export const source = readFileSync(new URL('../examples/workflows/advanced.yaml',import.meta.url),'utf8')
  .replaceAll('\r\n','\n')
const deps = planExample()
export const bundle = compilePlan(source,deps)
export const replay = advancedReplay(bundle,deps.sources)
// Preparing a fold compiles every locked schema, so prepare each bundle once.
const folds = new WeakMap([[bundle,replay]])
function prepare(compiled, sources) {
  if (!folds.has(compiled)) folds.set(compiled,advancedReplay(compiled,sources))
  return folds.get(compiled)
}

// Synthetic host. `children` names the slots bound to workflows. `resume` is a
// stored run to continue, with its history, admission and payloads. These IDs and payload bytes are local to the example.
export function fixture(input, compiled = bundle, deployment = digest('example deployment'),
  { record = false, sources = deps.sources, execution = 'example', parent, children, resume } = {}) {
  const fold = prepare(compiled,sources)
  const payloads = resume?.payloads ?? new Map()
  function store(value) {
    const bytes = bounded(() => Buffer.from(JSON.stringify(value)))
    const key = 'sha256-' + createHash('sha256').update(bytes).digest('hex')
    payloads.set(key,bytes)
    return key
  }
  const admission = resume?.admission ?? { execution, revision:compiled.revision, input:store(input), deployment,
    ...(parent && { parent }) }
  const history = resume?.history ?? { schemaVersion:record || parent || children ? '1.1.0' : '1.0.0', ...admission, events:[] }
  const read = () => fold(history,admission,payloads)
  // One commit holds the transitions since the last event and the next event.
  // Cancellation is committed alone, because it may overtake a computed edge.
  function append(event) {
    const records = record && event.kind !== 'cancelRequested'
    const batch = [...(records ? pendingTransitions(fold,history,admission,payloads) : []), event]
    const proposed = { ...history, events:[...history.events,
      ...batch.map((e,i) => ({ ...e, sequence:history.events.length + 1 + i }))] }
    fold(proposed,admission,payloads)
    history.events = proposed.events
  }
  function claim(request = read().ready[0], attempt = 1) {
    const { step, itemPath, effect } = request
    const child = children?.has(request.slot) && { schemaVersion:'1.1.0', child:childExecution(effect) }
    const delivery = { schemaVersion:'1.0.0', execution:admission.execution, revision:admission.revision,
      step, itemPath, effect, attempt, delivery:'d' + history.events.length, ...child }
    append({ kind:'claimed', delivery })
    return delivery
  }
  function settle(delivery, value, failure, evidence) {
    const receipt = { delivery, payload:store(value), kind:failure ? 'failed' : 'succeeded', ...failure,
      ...(evidence && { evidence:store(evidence) }) }
    const result = appendReceipt(history,admission,receipt,compiled.plan)
    if (result.changed) append(receipt)
    return result.changed
  }
  function signal(fields, authorize) {
    const request = read().ready[0]
    const value = { request:request.effect, elapsedMs:5, id:request.step, ...fields }
    checkSignal(request,value,authorize)
    settle(claim(request),value)
  }
  function finish() {
    const { status, value } = read()
    if (status !== 'cancelled' && history.events.at(-1)?.kind !== status) append({ kind:status, payload:store(value) })
    return { history, expected:read(), payloads:Object.fromEntries([...payloads].map(([k,b]) => [k,b.toString()])) }
  }
  return { fold, history, admission, payloads, store, read, append, claim, settle, signal, finish }
}

// Complete runs of the 1.0 coffee shop. The key is the number of steps that succeed.
export function coffee(successes, record = false) {
  const source = readFileSync(new URL('../examples/workflows/coffee-shop.yaml',import.meta.url),'utf8')
  const f = fixture({ order:'A' },compilePlan(source,deps),undefined,{ record })
  for (let i = 0; f.read().status === 'pending'; i++) {
    const [request] = f.read().ready
    const output = request.step === 'recordOrder' ? { receipt:'R1' } : {}
    if (i < successes) f.settle(f.claim(request),output)
    else f.settle(f.claim(request),{},{ classification:'declared', code:Object.keys(request.operation.errors)[0] })
  }
  return f
}

export const reply = { kind:'reply', source:'https://example.org/events', type:'review.ready',
  correlation:'batch', value:{ done:false } }
export function vectors(deployment) {
  const start = input => fixture(input, bundle, deployment)
  const empty = start({ title:'batch', requirements:[], confirm:false })
  const mixed = start({ title:'batch', requirements:[{},{}], confirm:true })
  const first = mixed.claim()
  const second = mixed.claim()
  mixed.settle(second,{ reason:'missing' },{ classification:'declared', code:'unresolved' })
  mixed.settle(first,{ index:0 })
  mixed.signal(reply)
  mixed.settle(mixed.claim(),{ done:false })
  mixed.settle(mixed.claim(),{ done:true })
  const left = mixed.claim()
  const right = mixed.claim()
  mixed.settle(right,{ side:'right' })
  mixed.settle(left,{ side:'left' })
  mixed.signal({ kind:'approved', actor:'reviewer', permission:'approve',
    subject:mixed.read().ready[0].subject }, actor => actor === 'reviewer')
  const expired = start({ title:'batch', requirements:[], confirm:true })
  expired.signal({ kind:'timeout', elapsedMs:30000 })
  const cancelled = start({ title:'batch', requirements:[], confirm:true })
  const pending = cancelled.claim()
  cancelled.append({kind:'cancelRequested'})
  const late = {...reply, id:'late', request:pending.effect, elapsedMs:6}
  cancelled.settle(pending,late)
  if (cancelled.settle(pending,late)) throw Error('DUPLICATE_COMMITTED')
  cancelled.append({kind:'cancelled'})
  const stopped = start({ title:'batch', requirements:[], confirm:true })
  stopped.signal({...reply,value:{done:true}})
  const retry = stopped.claim()
  const failed = stopped.claim()
  stopped.append({kind:'uncertain',delivery:retry})
  stopped.append({kind:'fencedNotStarted',delivery:retry,evidence:digest('verified')})
  stopped.settle(failed,{}, {classification:'declared',code:'unresolved'})
  return { empty:empty.finish(), mixed:mixed.finish(), expired:expired.finish(),
    cancelled:cancelled.finish(), stopped:stopped.finish() }
}

// Expected traces for released histories and for coffee runs with recorded edges.
export function traceVectors() {
  const released = JSON.parse(readFileSync(new URL('../conformance/advanced.json',import.meta.url)))
  const entry = (fold,{ history, payloads }) => {
    const { events, ...admission } = history
    const bytes = new Map(Object.entries(payloads).map(([k,v]) => [k,Buffer.from(v)]))
    const entries = trace(fold,history,admission,bytes)
    return { entries, text:renderTrace(entries) }
  }
  const advanced = Object.fromEntries(Object.entries(released).map(([name,run]) => [name,entry(replay,run)]))
  const recorded = Object.fromEntries([['declined',0],['receiptFailed',2],['complete',7]].map(([name,count]) => {
    const f = coffee(count,true)
    const run = f.finish()
    return [name,{ ...run, trace:entry(f.fold,run) }]
  }))
  // Apply each change to the recorded `receiptFailed` run. Index counts from zero.
  const rejections = [
    { id:'altered-edge', index:2, set:{ edge:'error' }, error:'TRANSITION_MISMATCH' },
    { id:'altered-reads', index:2, set:{ reads:digest('other') }, error:'TRANSITION_MISMATCH' },
    { id:'altered-step', index:2, set:{ step:'recordOrder' }, error:'TRANSITION_MISMATCH' },
    { id:'missing-between-two', index:5, remove:true, error:'TRANSITION_MISMATCH' }
  ]
  // Integer keys come first in canonical order. `choose` reads one branch.
  const doc = readWorkflow(source)
  const { steps } = doc
  const from = pointer => ({ from:pointer })
  steps.review.input = { project:{ source:from('/input/requirements'),
    capture:{ b:from('/input/title'), a:from('/input/confirm') }, body:from('/item') } }
  steps.checks = { parallel:{
    right:{ call:'reviewer', input:from('/input') },
    left:{ call:'reviewer', input:{ object:{ b:from('/input/title'), 10:from('/input/confirm'), 9:from('/input'),
      a:{ choose:{ when:from('/input/confirm'), then:from('/input/title'), else:from('/input') } } } } }
  }, join:'collect', maxConcurrency:1, success:'complete', error:'unresolved' }
  steps.route.then = 'checks'
  for (const id of ['response','refine','sign']) delete steps[id]
  const ordering = compilePlan(JSON.stringify(doc),deps)
  const f = fixture({ title:'batch', requirements:[], confirm:true },ordering,undefined,{ record:true })
  while (f.read().status === 'pending') f.settle(f.claim(),{})
  const run = f.finish()
  recorded.readOrder = { plan:ordering, ...run, trace:entry(f.fold,run) }
  // A request overtakes each edge that no earlier event has followed.
  const overtaken = Object.fromEntries(Object.entries({
    entry:() => {},
    call:f => f.settle(f.claim(),{ reason:'missing' },{ classification:'declared', code:'unresolved' }),
    signal:f => f.signal({ ...reply, value:{ done:true } })
  }).flatMap(([name,script]) => [false,true].map(record => {
    // Only the call run has a requirement, so it starts with a claim.
    const requirements = name === 'call' ? [{}] : []
    const f = fixture({ title:'batch', requirements, confirm:true },bundle,undefined,{ record })
    script(f)
    const before = renderTrace(trace(f.fold,f.history,f.admission,f.payloads))
    f.append({ kind:'cancelRequested' })
    f.append({ kind:'cancelled' })
    const run = f.finish()
    return [name + (record ? '-recorded' : ''),{ ...run, before, trace:entry(f.fold,run) }]
  })))
  return { advanced, recorded, overtaken, rejections }
}

if (import.meta.main) {
  const save = (path, data) => writeFileSync(new URL('../' + path,import.meta.url), JSON.stringify(data,null,2) + '\n')
  save('examples/plans/advanced.json',bundle)
  save('conformance/advanced.json',vectors())
  save('conformance/traces.json',traceVectors())
}
