import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as refundCode from '../examples/v2/refund/implementations.mjs'
import { bpmn } from '../tools/v2/bpmn.mjs'
import { check } from '../tools/v2/check.mjs'
import { indexSystem, readSystem } from '../tools/v2/read.mjs'
import { render } from '../tools/v2/render-views.mjs'
import { createEngine } from '../tools/v2/run.mjs'
import { decisionCard, duration, label, lines, mark, mermaid, page, procedureFlow, runSequence, systemMap, views } from '../tools/v2/views.mjs'

const path = relative => fileURLToPath(new URL(`../${relative}`, import.meta.url))
const example = name => readSystem(path(`examples/v2/${name}/sops.yaml`))
const office = name => readSystem(path(`conformance/v2/cases/${name}.yaml`))
const node = (graph, id) => graph.nodes.find(one => one.id === id)
const arrows = graph => graph.edges.map(edge => `${edge.from} ${edge.kind} ${edge.to}${edge.label ? `: ${edge.label}` : ''}`)

// ------------------------------------------------------------------ the system

test('system: units are nodes inside their environment, and each arrow comes from a step', () => {
  const graph = systemMap(office('valid'))
  assert.deepEqual(graph.nodes, [
    { id: 'outside', kind: 'outside', label: 'Host' },
    { id: 'org.example.office', kind: 'environment', label: 'Office', at: 'org.example.office' },
    { id: 'org.example.office.clerk', kind: 'unit', label: 'Clerk', at: 'org.example.office.clerk', inside: 'org.example.office' },
    { id: 'org.example.office.archive', kind: 'unit', label: 'Archive', at: 'org.example.office.archive', inside: 'org.example.office' }
  ])
  assert.deepEqual(graph.edges, [
    { from: 'outside', to: 'org.example.office.clerk', kind: 'starts', label: 'Answer letter', at: 'org.example.answer-letter' },
    { from: 'org.example.office.clerk', to: 'org.example.office.archive', kind: 'asks', label: 'File letter', at: 'org.example.file-letter' }
  ])
})

test('system: asking waits, telling does not, and what a unit keeps is drawn with it', () => {
  const graph = systemMap(example('refund'))
  const desk = 'org.example.support.desk'
  assert.ok(arrows(graph).includes(`${desk} asks org.example.support.orders: Find order`))
  assert.ok(arrows(graph).includes(`${desk} tells org.example.support.mailer: Send message`))
  assert.ok(arrows(graph).includes(`${desk} keeps ${desk} keeps limit`))
  // The limit is read and never stored: it must be given before the first run.
  assert.equal(node(graph, `${desk} keeps limit`).kind, 'given')
  assert.equal(node(systemMap(example('coffee-shop')), 'coffee.shop.counter keeps drinks').kind, 'kept')
})

test('system: a procedure that nobody executes is a node of its own, and a finding is put on the thing it is at', () => {
  const system = office('cross-boundary-nobody')
  const graph = mark(systemMap(system), check(system))
  // The check also reports that the procedure is written nowhere, and that finding is at the procedure.
  assert.deepEqual(node(graph, 'nobody org.example.file-letter'), { id: 'nobody org.example.file-letter', kind: 'nobody', label: 'Nobody: org.example.file-letter', at: 'org.example.file-letter', findings: ['UNWRITTEN'] })
  assert.ok(arrows(graph).includes('org.example.office.clerk asks nobody org.example.file-letter: org.example.file-letter'))
  assert.deepEqual(node(graph, 'org.example.office').findings, ['CROSS_BOUNDARY'])
  assert.match(mermaid(graph), /subgraph n2\["Office - CROSS_BOUNDARY"\]/)
  assert.match(mermaid(graph), /class n2,n4 missing/)
})

test('system: a root that asks its own outside has an arrow to the host', () => {
  // The office without its archive: it asks its outside to file the answer.
  const { root } = office('valid')
  root.depends = [{ procedure: 'org.example.file-letter', definition: 'The office asks its outside to file an answer.' }]
  root.wiring = root.wiring.filter(wire => wire.procedure !== 'org.example.file-letter')
  root.units = root.units.filter(unit => unit.id !== 'org.example.office.archive')
  const graph = systemMap(indexSystem(root))
  assert.ok(arrows(graph).includes('org.example.office.clerk asks outside: org.example.file-letter'))
})

// --------------------------------------------------------------- one procedure

test('procedure: the kind of a step comes from its work and its ways out', () => {
  const graph = procedureFlow(example('refund'), 'org.example.handle-refund')
  const kinds = Object.fromEntries(graph.nodes.map(one => [one.id.split('.').pop(), one.kind]))
  assert.deepEqual(kinds, {
    start: 'call', draft: 'call', sort: 'decision', approve: 'call', approved: 'decision', declined: 'move', unanswered: 'operation',
    refuse: 'move', pay: 'call', settle: 'call', found: 'decision', again: 'call', tell: 'trigger', end: 'end'
  })
  assert.equal(node(graph, 'org.example.handle-refund.approve').label, 'approve: Approve refund (Team lead) - waits at most 3 days')
  assert.equal(node(graph, 'org.example.handle-refund.tell').label, 'tell: Send message (Mailer), no wait')
  // A way out of a decision carries the name of the step it leads to.
  assert.ok(arrows(graph).includes('org.example.handle-refund.sort next org.example.handle-refund.approve: approve'))
  assert.ok(arrows(graph).includes('org.example.handle-refund.start next org.example.handle-refund.draft'))
  assert.ok(arrows(graph).includes('org.example.handle-refund.approve fails org.example.handle-refund.unanswered: fails, or no answer in 3 days'))
})

test('procedure: the error step is drawn only when a step can end there by a limit or by name', () => {
  const refund = procedureFlow(example('refund'), 'org.example.handle-refund')
  assert.equal(node(refund, 'org.example.handle-refund.error'), undefined)
  // The first step of the onboarding has a limit and names no error exit.
  const onboarding = procedureFlow(example('onboarding'), 'org.example.onboard-employee')
  assert.equal(node(onboarding, 'org.example.onboard-employee.error').kind, 'error')
  assert.ok(arrows(onboarding).includes('org.example.onboard-employee.start fails org.example.onboard-employee.error: fails, or no answer in 14 days'))
  assert.equal(node(onboarding, 'org.example.onboard-employee.start').label, 'start: Create account (IT) + Prepare laptop (IT) + Enroll in payroll (Finance) - all at the same time - waits at most 14 days')
})

test('procedure: a step that works once per item says how many at a time', () => {
  const graph = procedureFlow(example('sync'), 'org.example.sync-customers')
  assert.match(node(graph, 'org.example.sync-customers.copy').label, /once per item of \/data\/customers, 5 at a time$/)
  assert.throws(() => procedureFlow(example('sync'), 'org.example.nothing'), /^Error: UNKNOWN_PROCEDURE org\.example\.nothing$/)
})

test('duration: an ISO 8601 duration is written in words, and anything else stays as written', () => {
  assert.deepEqual(['P3D', 'PT1M', 'PT30S', 'P1DT12H', 'P2W', 'soon'].map(duration), ['3 days', '1 minute', '30 seconds', '1 day 12 hours', '2 weeks', 'soon'])
})

// ---------------------------------------------------------------- one decision

test('decision: what it is taken on, where each comes from, and where it can lead', () => {
  const address = 'org.example.handle-refund.sort'
  const graph = decisionCard(example('refund'), address)
  assert.deepEqual(arrows(graph), [
    `place /data/proposal knows ${address}`,
    'org.example.handle-refund.draft knows place /data/proposal',
    `kept limit knows ${address}`,
    `${address} leads outcome refuse`,
    `${address} leads outcome approve`,
    `${address} leads outcome pay`
  ])
  assert.equal(node(graph, 'org.example.handle-refund.draft').label, 'draft: Propose decision (Assistant)')
  assert.equal(node(graph, 'kept limit').kind, 'given')
  assert.equal(node(graph, 'outcome pay').at, 'org.example.handle-refund.pay')
  assert.throws(() => decisionCard(example('refund'), 'org.example.handle-refund.pay'), /^Error: NOT_A_DECISION /)
})

test('decision: what the caller gave is drawn as given when the procedure is asked for', () => {
  // The clerk of the office decides on the letter itself: file the answer, or end.
  const { root } = office('valid')
  root.units[0].procedures[0].steps.start.redirects = ['file', 'end']
  const card = decisionCard(indexSystem(root), 'org.example.answer-letter.start')
  assert.deepEqual(arrows(card), [
    'place /parameters/letter knows org.example.answer-letter.start',
    'asked parameters knows place /parameters/letter',
    'org.example.answer-letter.start leads outcome file',
    'org.example.answer-letter.start leads outcome end'
  ])
})

// --------------------------------------------------------------------- one run

test('run: the log gives who asked whom in order, and the way each decision went', async () => {
  const system = example('refund')
  const engine = createEngine(system, { implementations: refundCode.implementations(refundCode.createWorld()), kept: refundCode.given() })
  await engine.start('org.example.handle-refund', { authority: 'customer', parameters: { request: { customer: 'bo@example.org', order: 'A-2', reason: 'It never arrived' } } })
  await engine.settle()
  const graph = runSequence(system, engine.log)
  const short = id => id.split('.').pop()
  assert.deepEqual(graph.edges.map(edge => `${short(edge.from)} ${edge.kind} ${short(edge.to)}: ${edge.label}`), [
    'outside starts desk: Handle refund',
    'desk asks orders: Find order',
    'desk asks assistant: Propose decision',
    'desk decided desk: sort: approve',
    'desk asks lead: Approve refund',
    'desk decided desk: approved: pay',
    'desk asks payments: Pay refund',
    'desk tells mailer: Send message'
  ])
  const text = mermaid(graph)
  assert.match(text, /^sequenceDiagram\n {2}actor n1 as Host\n {2}participant n2 as Refund desk\n/)
  assert.match(text, /\n {2}Note over n2: decided sort: approve\n/)
  assert.match(text, /\n {2}n2-\)n7: Send message$/)
})

test('run: a procedure that ended with an error is marked', async () => {
  const system = example('refund')
  const code = refundCode.implementations(refundCode.createWorld())
  const engine = createEngine(system, { implementations: { ...code, 'org.example.find-order.start': () => { throw new Error('the order system is down') } }, kept: refundCode.given() })
  await engine.start('org.example.handle-refund', { authority: 'customer', parameters: { request: { customer: 'ada@example.org', order: 'A-1', reason: 'It arrived broken' } } })
  await engine.settle()
  assert.match(mermaid(runSequence(system, engine.log)), /n2->>n3: Find order \(error\)/)
})

// ------------------------------------------------------------------ the writers

test('mermaid: the same description gives the same text, and only generated identifiers reach the syntax', () => {
  const graph = systemMap(example('coffee-shop'))
  assert.equal(mermaid(graph), mermaid(JSON.parse(JSON.stringify(graph))))
  assert.equal(label('a "b" [c] | d; e'), 'a  U+22 b U+22   U+5B c U+5D   U+7C  d U+3B  e')
  assert.equal(label('  two\n lines '), 'two lines')
  assert.throws(() => label(' '), /^Error: INVALID_LABEL$/)
  const hostile = { view: 'system', nodes: [{ id: 'a', kind: 'unit', label: 'x"] --> y["z' }], edges: [] }
  assert.equal(mermaid(hostile), 'flowchart LR\n  n1["x U+22  U+5D  -- U+3E  y U+5B  U+22 z"]')
})

test('lines: a unit, a procedure and a step are found in the text of the document', () => {
  const file = path('conformance/v2/cases/valid.yaml')
  const text = readFileSync(file, 'utf8')
  const found = lines(text)
  const line = address => text.split('\n')[found.get(address) - 1].trim()
  assert.equal(line('org.example.office.clerk'), '- id: org.example.office.clerk')
  assert.equal(line('org.example.answer-letter'), '- id: org.example.answer-letter')
  assert.equal(line('org.example.answer-letter.file'), 'file:')
  assert.equal(found.get('org.example.office'), 2)
})

test('page: one page holds the system, each procedure and each decision, with a link to the line of each', () => {
  const file = path('examples/v2/refund/sops.yaml')
  const system = readSystem(file)
  const text = page(system, { text: readFileSync(file, 'utf8') })
  assert.equal(text.match(/```mermaid/g).length, 1 + system.procedures.size + views(system).decisions.length)
  assert.match(text, /\n### Handle refund\n\n`org\.example\.handle-refund`, executed by Refund desk\. .* \[Line \d+\]\(sops\.yaml#L\d+\)\.\n/)
  assert.match(text, /\nRule: /)
  assert.doesNotMatch(text, /What the check reports|## One run|## Other formats/)
})

// ------------------------------------------------------------------------ BPMN

const ids = (xml, pattern) => [...xml.matchAll(pattern)].map(match => match[1])

test('BPMN: every reference names something in the file, and every shape has a position', () => {
  for (const name of ['coffee-shop', 'refund', 'onboarding', 'sync', 'repair']) {
    const system = example(name)
    for (const id of system.procedures.keys()) {
      const { xml } = bpmn(system, id)
      const declared = ids(xml, /<bpmn:[A-Za-z]+ id="([^"]+)"/g)
      assert.equal(new Set(declared).size, declared.length, `${id}: an id is used twice`)
      const known = new Set(declared)
      for (const pattern of [/sourceRef="([^"]+)"/g, /targetRef="([^"]+)"/g, /attachedToRef="([^"]+)"/g, /bpmnElement="([^"]+)"/g, /<bpmn:incoming>([^<]+)</g, /<bpmn:outgoing>([^<]+)</g]) {
        for (const reference of ids(xml, pattern)) assert.ok(known.has(reference), `${id}: ${reference} is not in the file`)
      }
      const drawn = new Set(ids(xml, /bpmnElement="([^"]+)"/g))
      for (const one of ids(xml, /<bpmn:(?:startEvent|endEvent|task|businessRuleTask|sendTask|callActivity|subProcess|exclusiveGateway|boundaryEvent|sequenceFlow) id="([^"]+)"/g)) assert.ok(drawn.has(one), `${id}: ${one} has no position`)
      // What is opened is closed, in order.
      const open = []
      for (const [, closing, tag, selfClosing] of xml.replace(/<\?xml[^>]*\?>/, '').matchAll(/<(\/?)([A-Za-z:]+)(?:\s[^<>]*?)?(\/?)>/g)) {
        if (selfClosing) continue
        if (closing) assert.equal(open.pop(), tag, `${id}: ${tag} is closed out of order`)
        else open.push(tag)
      }
      assert.deepEqual(open, [])
    }
  }
})

test('BPMN: a step becomes the element that says the same thing', () => {
  const { xml, notes } = bpmn(example('refund'), 'org.example.handle-refund')
  assert.deepEqual(notes, [])
  assert.match(xml, /<bpmn:callActivity id="step_start" name="Find order \(Order system\)" calledElement="org\.example\.find-order">/)
  assert.match(xml, /<bpmn:businessRuleTask id="step_sort" name="sort">/)
  assert.match(xml, /<bpmn:exclusiveGateway id="step_sort_way">/)
  assert.match(xml, /<bpmn:sequenceFlow id="[^"]+" sourceRef="step_sort_way" targetRef="step_approve" name="approve"\/>/)
  assert.match(xml, /<bpmn:sendTask id="step_tell" name="Send message \(Mailer\)">/)
  // The limit of a step is a timer on its border, with the duration as it is written.
  assert.match(xml, /<bpmn:boundaryEvent id="step_approve_late" name="3 days" attachedToRef="step_approve">.*<bpmn:timeDuration>P3D<\/bpmn:timeDuration>/)
  assert.match(xml, /<bpmn:sequenceFlow id="[^"]+" sourceRef="step_approve_late" targetRef="step_unanswered"\/>/)
  assert.match(xml, /<bpmn:boundaryEvent id="step_approve_failed" name="fails" attachedToRef="step_approve">.*<bpmn:errorEventDefinition /)
  // What BPMN has no place for is kept as words.
  assert.match(xml, /<bpmn:documentation>Decides who must confirm the proposal\.\nreads: proposal at \/data\/proposal\nwrites: route at \/data\/route<\/bpmn:documentation>/)
  // The error step is not drawn: no step of this procedure ends there by name or by a limit.
  assert.doesNotMatch(xml, /id="step_error"/)
})

test('BPMN: what BPMN cannot say is told in notes', () => {
  const onboarding = bpmn(example('onboarding'), 'org.example.onboard-employee')
  assert.deepEqual(onboarding.notes, ['Step start calls 3 procedures. It is one collapsed activity, and the procedures are named in its documentation.'])
  assert.match(onboarding.xml, /<bpmn:subProcess id="step_start" name="Create account \+ Prepare laptop \+ Enroll in payroll">/)
  assert.match(onboarding.xml, /calls at the same time: org\.example\.create-account \(IT\), org\.example\.prepare-laptop \(IT\), org\.example\.enroll-in-payroll \(Finance\)/)
  // A limit without a named error exit ends the procedure with an error.
  assert.match(onboarding.xml, /<bpmn:endEvent id="step_error" name="error">.*<bpmn:errorEventDefinition /)
  const sync = bpmn(example('sync'), 'org.example.sync-customers')
  assert.deepEqual(sync.notes, ['Step copy works on 5 at the same time. BPMN says one after the other or all at once: the number is kept in the documentation of the step.'])
  assert.match(sync.xml, /<bpmn:multiInstanceLoopCharacteristics isSequential="false"\/>/)
  assert.throws(() => bpmn(example('sync'), 'org.example.nothing'), /^Error: UNKNOWN_PROCEDURE org\.example\.nothing$/)
})

// -------------------------------------------------------------- generated files

test('the pictures beside each example are what the tools write now', async () => {
  for (const name of ['coffee-shop', 'refund', 'onboarding', 'sync', 'repair']) {
    for (const [file, content] of Object.entries(await render(name))) {
      assert.equal(readFileSync(path(`examples/v2/${name}/${file}`), 'utf8').replaceAll('\r\n', '\n'), content, `examples/v2/${name}/${file} is stale: run node tools/v2/render-views.mjs`)
    }
  }
})

test('every case of the check can be drawn', () => {
  const expected = JSON.parse(readFileSync(path('conformance/v2/expected.json'), 'utf8'))
  for (const name of Object.keys(expected)) {
    const system = office(name)
    assert.doesNotThrow(() => { page(system, { findings: check(system) }); for (const id of system.procedures.keys()) bpmn(system, id) }, name)
  }
})

// -------------------------------------------------------------------- the page

test('decision: a place that no step writes before the decision is drawn as nothing', () => {
  // The clerk decides on a place that nothing writes.
  const { root } = office('valid')
  const { start } = root.units[0].procedures[0].steps
  start.redirects = ['file', 'end']
  start.reads = { stamp: '/data/stamp' }
  const card = decisionCard(indexSystem(root), 'org.example.answer-letter.start')
  assert.deepEqual(node(card, 'nothing /data/stamp'), { id: 'nothing /data/stamp', kind: 'nothing', label: 'Nothing writes it' })
  assert.match(mermaid(card), /class n3 missing/)
})

test('BPMN: an operation is a task, each item in turn is sequential, and a named error exit is a flow from the border', () => {
  const refund = bpmn(example('refund'), 'org.example.handle-refund').xml
  assert.match(refund, /<bpmn:task id="step_unanswered" name="unanswered">/)
  assert.match(refund, /<bpmn:sequenceFlow id="[^"]+" sourceRef="step_approve_failed" targetRef="step_unanswered"\/>/)
  assert.match(refund, /<bpmn:endEvent id="step_end" name="end">/)
  // The office asks for one answer per letter, one after the other.
  const { root } = office('valid')
  const { start } = root.units[0].procedures[0].steps
  start.reads = { letter: '/parameters/letters' }
  start.each = '/parameters/letters'
  assert.match(bpmn(indexSystem(root), 'org.example.answer-letter').xml, /<bpmn:task id="step_start" name="start">.*<bpmn:multiInstanceLoopCharacteristics isSequential="true"\/><\/bpmn:task>/s)
})

test('the pictures in the page are what the tools write for the office', () => {
  const text = readFileSync(path('docs/v2/views.md'), 'utf8').replaceAll('\r\n', '\n')
  const blocks = [...text.matchAll(/```mermaid\n([\s\S]*?)\n```/g)].map(match => match[1])
  const valid = office('valid')
  const hole = office('cross-boundary-nobody')
  assert.deepEqual(blocks, [
    mermaid(systemMap(valid)),
    mermaid(mark(systemMap(hole), check(hole))),
    mermaid(procedureFlow(valid, 'org.example.answer-letter'))
  ])
  assert.deepEqual(JSON.parse(/```json\n([\s\S]*?)\n```/.exec(text)[1]), systemMap(valid))
})
