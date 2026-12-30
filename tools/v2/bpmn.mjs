// Writes one procedure of a document of version 2.0.0 as a BPMN 2.0 file,
// for a process modelling tool. See docs/v2/views.md for what BPMN can say
// and what it cannot.
//
//   node tools/v2/bpmn.mjs examples/v2/refund/sops.yaml org.example.handle-refund
//
// The file holds a position for every shape, on a grid. It is one way out of
// the format: nothing reads BPMN back.
//
// No network access, clock or random source.
import { fileURLToPath } from 'node:url'
import { ask, callsOf, list, readSystem } from './read.mjs'
import { duration } from './views.mjs'

const escape = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
// An XML name: letters, digits, dot, dash and underscore, not starting with a digit.
const xmlName = value => String(value).replace(/[^A-Za-z0-9._-]/g, '_').replace(/^(?![A-Za-z_])/, '_')

const SIZES = { startEvent: [36, 36], endEvent: [36, 36], boundaryEvent: [36, 36], exclusiveGateway: [50, 50], subProcess: [150, 100] }
const WIDTH = 100, HEIGHT = 80, COLUMN = 180, ROW = 150, LEFT = 60, TOP = 60

export function bpmn(system, id) {
  const procedure = system.procedures.get(id)
  if (!procedure) throw Error(`UNKNOWN_PROCEDURE ${id}`)
  const units = system.executors.get(id) ?? []
  const named = one => system.procedures.get(one)?.name ?? one
  const who = (relation, one) => [...new Set(units.map(unit => {
    const answer = ask(system, unit, relation, one, true)
    return answer.unit ? system.units.get(answer.unit).name ?? answer.unit : answer.outside ? 'outside' : 'nobody'
  }))].join(', ')

  const nodes = [], flows = [], notes = [], taken = new Set()
  const fresh = wanted => { let name = xmlName(wanted); for (let n = 2; taken.has(name); n++) name = `${xmlName(wanted)}_${n}`; taken.add(name); return name }
  const keys = new Map(Object.keys(procedure.steps ?? {}).map(key => [key, fresh(`step_${key}`)]))
  const node = (tag, nodeId, attributes = {}, more = {}) => { nodes.push({ tag, id: nodeId, attributes, documentation: '', inner: '', ...more }); return nodeId }
  const flow = (from, to, name) => flows.push({ id: fresh(`flow_${flows.length + 1}`), from, to, name })
  const event = (kind, body = '') => `<bpmn:${kind} id="${fresh(`definition_${kind}`)}"${body ? `>${body}</bpmn:${kind}>` : '/>'}`

  const reached = new Set(Object.values(procedure.steps ?? {}).flatMap(step => [...list(step.redirects), step.error ?? (step.within ? 'error' : null)]).filter(Boolean))
  flow(node('startEvent', fresh('asked'), { name: `${procedure.name ?? id} is asked for` }), keys.get('start'))
  for (const [key, step] of Object.entries(procedure.steps ?? {})) {
    const own = keys.get(key)
    if (key === 'end') { node('endEvent', own, { name: 'end' }); continue }
    if (key === 'error' && !Object.keys(step).length) {
      if (reached.has('error')) node('endEvent', own, { name: 'error' }, { inner: event('errorEventDefinition') })
      continue
    }
    const called = callsOf(step), ways = list(step.redirects)
    // What BPMN has no place for is kept as words, in the documentation of the step.
    const words = [step.definition]
    for (const word of ['reads', 'writes']) if (step[word]) words.push(`${word}: ${Object.entries(step[word]).map(([name, place]) => `${name} at ${place}`).join(', ')}`)
    const some = (step.concurrency ?? 1) > 1
    if (some) {
      words.push(`at most ${step.concurrency} at the same time`)
      notes.push(`Step ${key} works on ${step.concurrency} at the same time. BPMN says one after the other or all at once: the number is kept in the documentation of the step.`)
    }
    const documentation = words.filter(Boolean).join('\n')
    const loop = step.each ? `<bpmn:multiInstanceLoopCharacteristics isSequential="${(step.concurrency ?? 1) === 1}"/>` : ''
    if (called.length > 1) {
      // Several procedures asked by one step: one activity, so that the error exit and the limit have a place.
      const how = step.concurrency === 0 || some ? 'at the same time' : 'one after the other'
      node('subProcess', own, { name: called.map(named).join(' + ') }, { documentation: [documentation, `calls ${how}: ${called.map(one => `${one} (${who('depends', one)})`).join(', ')}`].filter(Boolean).join('\n') })
      notes.push(`Step ${key} calls ${called.length} procedures. It is one collapsed activity, and the procedures are named in its documentation.`)
    } else if (called.length === 1) node('callActivity', own, { name: `${named(called[0])} (${who('depends', called[0])})`, calledElement: xmlName(called[0]) }, { documentation, inner: loop })
    else if (step.triggers) node('sendTask', own, { name: `${named(step.triggers)} (${who('triggers', step.triggers)})` }, { documentation })
    else node(ways.length > 1 ? 'businessRuleTask' : 'task', own, { name: step.name ?? key }, { documentation, inner: loop })
    if (ways.length > 1) {
      const gateway = node('exclusiveGateway', fresh(`${own}_way`))
      flow(own, gateway)
      for (const next of ways) flow(gateway, keys.get(next), next)
    } else if (ways.length === 1) flow(own, keys.get(ways[0]))
    if (step.error) flow(node('boundaryEvent', fresh(`${own}_failed`), { name: 'fails', attachedToRef: own }, { on: own, inner: event('errorEventDefinition') }), keys.get(step.error))
    if (step.within) flow(node('boundaryEvent', fresh(`${own}_late`), { name: duration(step.within), attachedToRef: own }, { on: own, inner: event('timerEventDefinition', `<bpmn:timeDuration>${escape(step.within)}</bpmn:timeDuration>`) }), keys.get(step.error ?? 'error'))
  }
  const known = new Set(nodes.map(one => one.id))
  const drawn = flows.filter(one => known.has(one.from) && known.has(one.to))

  const { boxes, lines } = place(nodes, drawn)
  const out = ['<?xml version="1.0" encoding="UTF-8"?>',
    `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="definitions" targetNamespace="urn:sops:${escape(xmlName(system.root.id))}">`,
    `  <bpmn:process id="${xmlName(id)}" name="${escape(procedure.name ?? id)}" isExecutable="false">`]
  if (procedure.definition) out.push(`    <bpmn:documentation>${escape(procedure.definition)}</bpmn:documentation>`)
  for (const one of nodes) {
    const attributes = Object.entries(one.attributes).map(([key, value]) => ` ${key}="${escape(value)}"`).join('')
    const documentation = one.documentation ? `<bpmn:documentation>${escape(one.documentation)}</bpmn:documentation>` : ''
    const incoming = drawn.filter(each => each.to === one.id).map(each => `<bpmn:incoming>${each.id}</bpmn:incoming>`).join('')
    const outgoing = drawn.filter(each => each.from === one.id).map(each => `<bpmn:outgoing>${each.id}</bpmn:outgoing>`).join('')
    out.push(`    <bpmn:${one.tag} id="${one.id}"${attributes}>${documentation}${incoming}${outgoing}${one.inner}</bpmn:${one.tag}>`)
  }
  for (const each of drawn) out.push(`    <bpmn:sequenceFlow id="${each.id}" sourceRef="${each.from}" targetRef="${each.to}"${each.name ? ` name="${escape(each.name)}"` : ''}/>`)
  out.push('  </bpmn:process>', '  <bpmndi:BPMNDiagram id="diagram">', `    <bpmndi:BPMNPlane id="plane" bpmnElement="${xmlName(id)}">`)
  for (const one of nodes) {
    const [x, y, width, height] = boxes.get(one.id)
    const extra = one.tag === 'exclusiveGateway' ? ' isMarkerVisible="true"' : one.tag === 'subProcess' ? ' isExpanded="false"' : ''
    out.push(`      <bpmndi:BPMNShape id="shape_${one.id}" bpmnElement="${one.id}"${extra}><dc:Bounds x="${x}" y="${y}" width="${width}" height="${height}"/></bpmndi:BPMNShape>`)
  }
  for (const each of drawn) out.push(`      <bpmndi:BPMNEdge id="edge_${each.id}" bpmnElement="${each.id}">${lines.get(each.id).map(([x, y]) => `<di:waypoint x="${x}" y="${y}"/>`).join('')}</bpmndi:BPMNEdge>`)
  out.push('    </bpmndi:BPMNPlane>', '  </bpmndi:BPMNDiagram>', '</bpmn:definitions>', '')
  return { xml: out.join('\n'), notes }
}

// Positions on a grid. A column is how far a shape is from the start, a row
// is where its column has room. A line travels between the rows and between
// the columns, where no shape stands.
function place(nodes, flows) {
  const byId = new Map(nodes.map(one => [one.id, one]))
  const standing = nodes.filter(one => !one.on)
  const base = id => byId.get(id).on ?? id // an event on the border of an activity stands where the activity stands
  const after = new Map(standing.map(one => [one.id, []]))
  for (const each of flows) if (base(each.from) !== base(each.to)) after.get(base(each.from)).push(base(each.to))

  // The order from the start, leaving out the flows that go back.
  const state = new Map(), back = new Set(), order = []
  const visit = id => {
    state.set(id, 'open')
    // The last way out is visited first, so that the first way out keeps the row of its step.
    for (const next of [...after.get(id)].reverse()) {
      if (state.get(next) === 'open') back.add(`${id} ${next}`)
      else if (!state.has(next)) visit(next)
    }
    state.set(id, 'done')
    order.unshift(id)
  }
  for (const one of standing) if (!state.has(one.id)) visit(one.id)

  const column = new Map(), row = new Map(), before = new Map(), used = new Map()
  for (const id of order) {
    if (!column.has(id)) column.set(id, 0)
    for (const next of after.get(id)) {
      if (back.has(`${id} ${next}`)) continue
      if (!before.has(next)) before.set(next, id)
      column.set(next, Math.max(column.get(next) ?? 0, column.get(id) + 1))
    }
  }
  for (const id of order) {
    const rows = used.get(column.get(id)) ?? used.set(column.get(id), new Set()).get(column.get(id))
    let wanted = before.has(id) ? row.get(before.get(id)) : 0
    while (rows.has(wanted)) wanted++
    rows.add(wanted)
    row.set(id, wanted)
  }

  const boxes = new Map()
  for (const one of standing) {
    const [width, height] = SIZES[one.tag] ?? [WIDTH, HEIGHT]
    boxes.set(one.id, [LEFT + column.get(one.id) * COLUMN + (WIDTH - width) / 2, TOP + row.get(one.id) * ROW + (HEIGHT - height) / 2, width, height])
  }
  const sitting = new Map()
  for (const one of nodes.filter(one => one.on)) {
    const [x, y, , height] = boxes.get(one.on)
    const count = sitting.get(one.on) ?? 0
    sitting.set(one.on, count + 1)
    boxes.set(one.id, [x + 4 + count * 56, y + height - 18, 36, 36])
  }

  const between = rowIndex => TOP + rowIndex * ROW + HEIGHT + 32 // the free band under a row
  const lines = new Map()
  for (const [index, each] of flows.entries()) {
    const [sx, sy, sw, sh] = boxes.get(each.from)
    const [tx, ty, , th] = boxes.get(each.to)
    const from = base(each.from), to = base(each.to)
    const shift = (index % 4) * 6
    const enter = [[tx - 28 + (index % 3) * 6, ty + th / 2], [tx, ty + th / 2]]
    const band = row.get(to) > row.get(from) ? between(row.get(to) - 1) + shift : between(row.get(to)) + shift
    if (byId.get(each.from).on) {
      // From an event on a border: down into the band under its activity, then to the target.
      const under = between(row.get(from)) + shift
      lines.set(each.id, [[sx + sw / 2, sy + sh], [sx + sw / 2, under], [enter[0][0], under], ...enter])
    } else if (row.get(from) === row.get(to) && column.get(to) === column.get(from) + 1) {
      lines.set(each.id, [[sx + sw, sy + sh / 2], [tx, ty + th / 2]])
    } else {
      const leave = sx + sw + 14 + (index % 3) * 6
      lines.set(each.id, [[sx + sw, sy + sh / 2], [leave, sy + sh / 2], [leave, band], [enter[0][0], band], ...enter])
    }
  }
  return { boxes, lines }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [file, id] = process.argv.slice(2)
  if (!file || !id) {
    console.error('USAGE node tools/v2/bpmn.mjs <document> <procedure id>')
    process.exit(2)
  }
  const { xml, notes } = bpmn(readSystem(file), id)
  for (const note of notes) console.error(note)
  process.stdout.write(xml)
}
