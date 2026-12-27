import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readWorkflow } from '../tools/workflow.mjs'
import { compilePlan, occurrencePointer, digest } from '../tools/plan.mjs'
import { planExample } from '../tools/plan-example.mjs'
import { checkProfiles } from '../tools/profiles.mjs'
import { resolveBindings } from '../tools/provider-bindings.mjs'
import { replayHistory } from '../tools/history.mjs'
import { advancedReplay } from '../tools/advanced.mjs'
import { source, bundle, fixture, replay, reply, vectors } from '../tools/advanced-example.mjs'

const read = path => readFileSync(new URL('../' + path,import.meta.url),'utf8').replaceAll('\r\n','\n')
const parsed = path => JSON.parse(read(path))
const input = { title:'batch', requirements:[], confirm:true }
const base = readWorkflow(source)
function change(edit) {
  const doc = structuredClone(base)
  edit(doc.steps,doc)
  return JSON.stringify(doc)
}
const compile = edit => compilePlan(change(edit),planExample())

test('locked 1.1 plan, source navigation and three rendered projections stay reproducible', () => {
  assert.deepEqual(bundle, parsed('examples/plans/advanced.json'))
  const markdown = read('docs/advanced-views.md')
  for (const id of Object.keys(base.steps)) {
    const line = source.split('\n').findIndex(s => s === '  ' + id + ':') + 1
    assert.ok(line && markdown.includes('[s_' + id + '](../examples/workflows/advanced.yaml#L' + line + ')'))
  }
  const reversed = compile((steps,doc) => {
    doc.steps = Object.fromEntries(Object.entries(steps).reverse())
    steps.checks.parallel = Object.fromEntries(Object.entries(steps.checks.parallel).reverse())
  })
  assert.deepEqual(reversed,bundle)
  assert.equal(occurrencePointer(bundle,{step:'checks',itemPath:[1]}),'/steps/checks/parallel/right')
  assert.equal(occurrencePointer(bundle,{step:'refine',itemPath:[1]}),'/steps/refine')
  for (const itemPath of [[],[2],[-1],[0,0]]) {
    assert.throws(() => occurrencePointer(bundle,{step:'checks',itemPath}),/INVALID_PATH/)
  }
  assert.notEqual(compile(s => s.sign.approval.permission = 'other').revision,bundle.revision)
  assert.equal(compile(s => s.sign.actor = 'other').revision,bundle.revision)
  assert.throws(() => compile(s => s.response.wait.reply.$ref = 'https://example.org/missing'),/UNLOCKED_PAYLOAD/)
})

test('closed grammar, bounds, paths and local scope', () => {
  for (const edit of [
    (s,d) => d.schemaVersion = '1.0.0', s => delete s.refine.loop.maxIterations,
    s => s.refine.loop.maxIterations = -1, s => s.refine.loop.maxIterations = 1.5,
    s => s.review.map.maxConcurrency = 0, s => s.review.map.join = 'race',
    s => s.checks.parallel = {}, s => s.checks.parallel.left.call = 'unknown',
    s => s.route.then = 'missing', s => s.route.else = 'review', s => s.sign.approved = 'sign',
    s => s.sign.approval.timeoutMs = 0, s => delete s.sign.approval.permission,
    s => delete s.response.timeout, s => s.response.wait.timeoutMs = 2 ** 53,
    s => s.response.wait.correlation = {from:'/steps/sign/output'},
    s => s.complete.return = {from:'/steps/sign/output'},
    s => s.response.timeout = 'refine', s => s.refine.loop.done = {from:'/input/done'},
    s => s.summarize.aggregate.combine = {from:'/steps/review/output'},
    s => s.route.call = 'reviewer', s => s.checks.parallel.left.input = {from:'/steps/checks/output'}
  ]) assert.throws(() => readWorkflow(change(edit),'broken.yaml'), e => e.file === 'broken.yaml' && e.line > 0 && e.col > 0)
  assert.throws(() => readWorkflow(source.replace('/state/done','/item/done'),'bad.yaml'),
    e => e.pointer === '/steps/refine/loop/done/from' && e.line === source.split('\n').findIndex(s => s.includes('/state/done')) + 1)
})

test('all profile subsets, syntax capability and branch-only provider slots', () => {
  const { engine } = parsed('examples/profiles/matrix.json')
  const required = { schemaVersion:'1.0.0', revision:bundle.revision, profiles:{}, extensions:{} }
  assert.throws(() => checkProfiles(bundle,engine,required),/EXTENSION_MISMATCH/)
  const names = ['core','collections','durability','messaging','human','artifacts']
  for (let mask=0;mask<64;mask++) {
    const profiles = Object.fromEntries(names.flatMap((n,i) => mask & (1<<i) ? [[n,'1.0.0']] : []))
    const run = () => checkProfiles(bundle,{...engine,profiles,extensions:{'org.sops.workflow':'1.1.0'}},required)
    if ((mask & 31) === 31) assert.deepEqual(run(),names.slice(0,5).sort())
    else assert.throws(run,/PROFILE_MISMATCH/)
  }
  const parallel = compile((s,doc) => {
    doc.requires.alternate = doc.requires.reviewer
    s.checks.parallel.left.call = 'alternate'
  })
  const operation = bundle.plan.nodes.find(n => n.id === 'review').operation
  const binding = { slot:'reviewer', operation, adapter:'org.example.fixture',
    implementation:digest('impl'), configuration:digest('config'), credentialRef:'fixture' }
  const selection = { schemaVersion:'1.0.0', bindings:[binding] }
  assert.throws(() => resolveBindings(parallel,selection,() => true),/MISSING_SLOT/)
  selection.bindings.push({...binding,slot:'alternate'})
  assert.equal(resolveBindings(parallel,selection,() => true).size,2)
})

test('S8 restart at every committed prefix including reversed and mixed outcomes', () => {
  const traces = parsed('conformance/advanced.json')
  assert.deepEqual(vectors(),traces)
  for (const { history, expected, payloads } of Object.values(traces)) {
    const bytes = new Map(Object.entries(payloads).map(([k,v]) => [k,Buffer.from(v)]))
    const {events,...header} = history
    for (let i=0;i<=events.length;i++) {
      const prefix = {...header,events:events.slice(0,i)}
      const admission = {...header,headVersion:i}
      const state = replay(prefix,admission,bytes)
      assert.deepEqual(replay(structuredClone(prefix),admission,bytes),state)
      const next = events[i]
      if (next?.kind === 'claimed') assert.equal(state.ready[0].effect,next.delivery.effect)
      if (state.status !== 'cancelling' && (next?.kind === 'succeeded' || next?.kind === 'failed'))
        assert.ok(state.outstanding.some(r => r.effect === next.delivery.effect))
      if (i === events.length) assert.deepEqual(state,expected)
    }
    bytes.set(header.input,Buffer.from('{}'))
    assert.throws(() => replay(history,header,bytes),/PAYLOAD_DRIFT/)
  }
  assert.deepEqual(traces.empty.expected.value,{ findings:[], last:{kind:'empty'} })
  assert.deepEqual(traces.mixed.expected.value.findings.map(v => v.kind),['success','error'])
  assert.equal(traces.expired.expected.status,'terminated')
  assert.equal(traces.stopped.expected.value.code,'unresolved')
})

test('source order, capacity, conflicting receipts and explicit error behavior', () => {
  const f = fixture({...input,requirements:[{},{},{}],confirm:false})
  const [a,b] = f.read().ready
  assert.throws(() => f.claim(b),/INVALID_CLAIM/)
  const d = f.claim(a)
  const e = f.claim(b)
  assert.deepEqual(f.read().ready,[])
  assert.equal(f.settle(e,{i:1}),true)
  assert.equal(f.settle(e,{i:1}),false)
  assert.throws(() => f.settle(e,{i:2}),/CONFLICTING_RECEIPT/)
  f.settle(f.claim(),{i:2})
  f.settle(d,{i:0})
  assert.deepEqual(f.read().value.findings.map(v => v.value.i),[0,1,2])
  const strict = fixture({...input,requirements:[{},{},{}]},compile(s => s.review.map.join = 'requireAll'))
  const first = strict.claim()
  const second = strict.claim()
  strict.settle(first,{}, {classification:'declared',code:'unresolved'})
  assert.equal(strict.read().ready.length,0)
  strict.settle(second,{})
  assert.equal(strict.read().status,'terminated')
  const fault = fixture({...input,requirements:[{}]})
  fault.settle(fault.claim(),{}, {classification:'permanent',code:'invalid'})
  assert.equal(fault.read().value.fault,'permanent')
})

test('bounded iteration checks zero, exhaustion, boolean strictness and ordered aggregation', () => {
  const zero = compile(s => s.refine.loop.maxIterations = 0)
  for (const done of [false,true]) {
    const f = fixture(input,zero)
    f.signal({...reply,value:{done}})
    assert.equal(f.read().ready[0]?.step,done ? 'checks' : undefined)
    if (!done) assert.equal(f.read().status,'terminated')
  }
  const f = fixture(input)
  f.signal(reply)
  for (const index of [0,1]) {
    assert.deepEqual(f.read().ready[0].itemPath,[index])
    f.settle(f.claim(),{done:false})
  }
  assert.equal(f.read().status,'terminated')
  assert.equal(fixture({...input,confirm:1}).read().value.code,'EXPECTED_BOOLEAN')
  const flatten = compile(s => {
    s.summarize.aggregate = 'flattenOne'
    s.summarize.input = {value:[[1],[2,[3]],[]]}
  })
  assert.deepEqual(fixture({...input,confirm:false},flatten).read().value.last,[1,2,[3]])
})

test('correlation, time boundary, rejected and superseded approvals', () => {
  const f = fixture(input)
  assert.throws(() => f.signal({...reply,correlation:'other'}),/UNMATCHED_REPLY/)
  assert.throws(() => f.signal({...reply,elapsedMs:30000}),/LATE_SIGNAL/)
  assert.throws(() => f.signal({kind:'timeout',elapsedMs:29999}),/EARLY_TIMEOUT/)
  f.signal({...reply,value:{done:true},elapsedMs:29999})
  f.settle(f.claim(),{side:'left'})
  f.settle(f.claim(),{side:'right'})
  const request = f.read().ready[0]
  const decision = {kind:'approved', actor:'alice', permission:'approve', subject:request.subject}
  assert.throws(() => f.signal(decision),/DENIED/)
  assert.throws(() => f.signal(decision,async () => true),/DENIED/)
  assert.throws(() => f.signal({...decision,subject:digest('changed')},() => true),/WRONG_DECISION/)
  assert.throws(() => f.signal({...decision,request:digest('prior revision')},() => true),/WRONG_SIGNAL/)
  assert.throws(() => f.signal({...decision,elapsedMs:60000},() => true),/LATE_SIGNAL/)
  f.signal({...decision,kind:'rejected'},() => true)
  assert.equal(f.read().status,'terminated')
})

test('cancellation suppresses late replies and an uncertain claim requires fencing', () => {
  const f = fixture(input)
  const d = f.claim()
  f.append({kind:'uncertain',delivery:d})
  assert.equal(f.read().ready.length,0)
  f.append({kind:'fencedNotStarted',delivery:d,evidence:digest('verified')})
  const retried = f.claim(f.read().ready[0],2)
  assert.equal(retried.effect,d.effect)
  f.append({kind:'cancelRequested'})
  assert.equal(f.read().status,'cancelling')
  assert.throws(() => f.append({kind:'cancelled'}),/UNRESOLVED/)
  f.settle(retried,{...reply,id:'late',elapsedMs:6,request:d.effect})
  assert.equal(f.read().status,'cancelling')
  f.append({kind:'cancelled'})
  assert.equal(f.read().status,'cancelled')
  assert.deepEqual(f.read().ready,[])
})

test('a stopped strict join closes only the fenced retry and runs its error handler once', () => {
  const strict = compile(s => {
    s.review.map.join = 'requireAll'
    s.review.error = 'recover'
    s.recover = {call:'reviewer',input:{value:{}},success:'fallback',error:'unresolved'}
    s.fallback = {return:{from:'/steps/recover/output'}}
  })
  for (const failFirst of [true,false]) {
    const f = fixture({...input,requirements:[{},{}]},strict)
    const a = f.claim()
    const b = f.claim()
    const fail = () => f.settle(b,{}, {classification:'declared', code:'unresolved'})
    if (failFirst) fail()
    f.append({kind:'uncertain',delivery:a})
    f.append({kind:'fencedNotStarted',delivery:a,evidence:digest('safe')})
    if (!failFirst) fail()
    assert.deepEqual(f.read().ready.map(r => r.step),['recover'])
    const state = replayHistory(f.history,f.admission,strict.plan)
    assert.equal(state.cancelRequested,false)
    assert.deepEqual(state.checkpoints.map(c => c.state.phase),['cancelled','completed'])
    assert.throws(() => f.claim(a,2),/JOIN_STOPPED/)
    assert.throws(() => f.settle(a,{}),/INVALID_TRANSITION/)
    const handler = f.claim()
    assert.deepEqual(f.read().ready,[])
    assert.equal(f.settle(handler,{recovered:true}),true)
    assert.equal(f.settle(handler,{recovered:true}),false)
    assert.equal(f.finish().expected.status,'returned')
    assert.throws(() => replayHistory(f.history,f.admission),/UNRESOLVED/)
    assert.throws(() => replayHistory(f.history,f.admission,bundle.plan),/WRONG_PLAN/)
  }
})

test('10,000 equal members, reversed completion and partial failure preserve occurrence identity', () => {
  const count = 10000
  const wide = compile(s => s.review.map.maxConcurrency = count)
  const f = fixture({...input,requirements:Array(count).fill({}),confirm:false},wide)
  const ready = f.read().ready
  assert.equal(ready.length,count)
  const deliveries = ready.map(({effect,step,itemPath},i) => ({
    schemaVersion:'1.0.0',execution:f.admission.execution,revision:wide.revision,
    delivery:'d' + i,attempt:1,effect,step,itemPath
  }))
  const events = f.history.events
  for (const delivery of deliveries) events.push({sequence:events.length+1,kind:'claimed',delivery})
  for (const delivery of deliveries.reverse()) {
    const [index] = delivery.itemPath
    const result = index % 7 === 0 ? {kind:'failed',classification:'declared',code:'unresolved'} : {kind:'succeeded'}
    events.push({sequence:events.length+1,delivery,payload:f.store({index}),...result})
  }
  const { findings } = f.read().value
  assert.equal(findings.length,count)
  for (const [i,row] of findings.entries()) {
    assert.equal(row.value.index,i)
    assert.equal(row.kind,i % 7 ? 'success' : 'error')
  }
})

test('locked seed and transition types, forged occurrences and wrong terminal payloads', () => {
  assert.throws(() => compile(s => s.summarize.aggregate.state.$ref = 'https://example.org/unlocked'),/UNLOCKED_PAYLOAD/)
  const seed = compile(s => s.summarize.aggregate.seed = {value:0})
  assert.equal(fixture(input,seed).read().value.code,'INVALID_STATE')
  const combine = compile(s => s.summarize.aggregate.combine = {value:false})
  const f = fixture({...input,requirements:[{}]},combine)
  const confirmed = f.claim()
  assert.equal(f.settle(confirmed,{}),true)
  assert.deepEqual(f.read().value,{fault:'evaluation',step:'summarize',code:'INVALID_STATE'})
  assert.equal(f.settle(confirmed,{}),false)
  f.finish()
  const empty = fixture({...input,confirm:false})
  assert.throws(() => empty.append({kind:'returned',payload:empty.store({})}),/WRONG_TERMINAL/)
  const wait = fixture(input)
  assert.throws(() => wait.claim({...wait.read().ready[0],effect:digest('another')}),/UNEXPECTED_OCCURRENCE/)
  const d = wait.claim()
  assert.throws(() => wait.settle(d,{...reply,id:'e',request:d.effect,elapsedMs:1,value:false}),/INVALID_PAYLOAD/)
})

test('equal approvals deduplicate, conflicts fail and deadline wins ties', () => {
  for (const timeout of [false,true]) {
    const f = fixture(input)
    f.signal({...reply,value:{done:true}})
    f.settle(f.claim(),{})
    f.settle(f.claim(),{})
    const request = f.read().ready[0]
    const decision = {request:request.effect,id:'d',kind:'approved',actor:'a',permission:'approve',
      subject:request.subject,elapsedMs:59999}
    if (timeout) {
      f.signal({kind:'timeout',elapsedMs:60000})
      assert.equal(f.read().status,'terminated')
    } else {
      const d = f.claim()
      f.settle(d,decision)
      assert.equal(f.settle(d,decision),false)
      assert.throws(() => f.settle(d,{...decision,kind:'rejected'}),/CONFLICTING_RECEIPT/)
      assert.equal(f.read().status,'returned')
    }
  }
})

test('live retries drain, collect preserves pending retries and provider faults stop them', () => {
  for (const join of ['collect','requireAll']) {
    const compiled = compile(s => s.review.map.join = join)
    for (const classification of ['declared','permanent']) for (const reclaimed of [false,true]) {
      const f = fixture({...input,requirements:[{},{}],confirm:false},compiled)
      const a = f.claim()
      const b = f.claim()
      f.append({kind:'uncertain',delivery:a})
      f.append({kind:'fencedNotStarted',delivery:a,evidence:digest('verified')})
      const ready = f.read().ready[0]
      const live = reclaimed && f.claim(ready,2)
      f.settle(b,{}, {classification,code:'unresolved'})
      const collecting = join === 'collect' && classification === 'declared'
      if (live) {
        assert.equal(f.read().outstanding.length,1)
        assert.throws(() => f.append({kind:'terminated',payload:digest('premature')}),/UNRESOLVED/)
        f.settle(live,{})
      } else if (collecting) {
        assert.deepEqual(f.read().ready,[ready])
        f.settle(f.claim(ready,2),{})
      }
      const {expected} = f.finish()
      assert.equal(expected.status,collecting ? 'returned' : 'terminated')
      if (classification === 'permanent') assert.equal(expected.value.fault,'permanent')
    }
  }
})

test('run cancellation at every boundary of a stopping failure and three sibling fences', () => {
  const strict = compile(s => {
    s.review.map.join = 'requireAll'
    s.review.map.maxConcurrency = 4
  })
  const restored = advancedReplay(strict,planExample().sources)
  for (let failAt=0;failAt<=3;failAt++) for (let cancelAt=0;cancelAt<=4;cancelAt++) {
    const f = fixture({...input,requirements:[{},{},{},{},{}]},strict)
    const failed = f.claim()
    const siblings = [f.claim(),f.claim(),f.claim()]
    for (const delivery of siblings) f.append({kind:'uncertain',delivery})
    const actions = siblings.map(delivery => () =>
      f.append({kind:'fencedNotStarted',delivery,evidence:digest('verified')}))
    actions.splice(failAt,0,() => f.settle(failed,{}, {classification:'declared',code:'unresolved'}))
    actions.splice(cancelAt,0,() => f.append({kind:'cancelRequested'}))
    for (const act of actions) {
      act()
      const prefix = structuredClone(f.history)
      assert.deepEqual(f.read(),restored(prefix,{...f.admission,headVersion:prefix.events.length},f.payloads))
      if (f.history.events.some(e => e.kind === 'cancelRequested')) assert.deepEqual(f.read().ready,[])
    }
    f.append({kind:'cancelled'})
    assert.equal(f.read().status,'cancelled')
    assert.deepEqual(replayHistory(f.history,f.admission,strict.plan).checkpoints.map(c => c.state.phase),
      ['completed','cancelled','cancelled','cancelled'])
  }
})

test('cancellation still verifies late receipt bytes and reply correlation', () => {
  const f = fixture(input)
  const d = f.claim()
  f.append({kind:'cancelRequested'})
  const late = {...reply,id:'late',request:d.effect,elapsedMs:1}
  assert.throws(() => f.settle(d,{...late,correlation:'wrong'}),/UNMATCHED_REPLY/)
  f.settle(d,late)
  f.append({kind:'cancelled'})
  f.payloads.delete(f.history.events[2].payload)
  assert.throws(() => f.read(),/PAYLOAD_DRIFT/)
})
