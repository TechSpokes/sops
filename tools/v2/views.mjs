// Draws what a document of version 2.0.0 says: the system, each procedure
// and each decision. From a log it draws one run. See docs/v2/views.md.
//
//   node tools/v2/views.mjs examples/v2/refund/sops.yaml
//   node tools/v2/views.mjs examples/v2/refund/sops.yaml --json
//
// A picture is first a plain description: nodes and edges, each with a kind.
// The Mermaid text is written from that description, and --json prints it.
// A picture adds nothing to the document.
//
// No network access, clock or random source.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { LineCounter, isMap, isSeq, parseDocument } from 'yaml'
import { check } from './check.mjs'
import { decisions, needs } from './describe.mjs'
import { ask, callsOf, list, readSystem, stepsOf } from './read.mjs'

const unitName = (system, id) => system.units.get(id)?.name ?? id
const procedureName = (system, id) => system.procedures.get(id)?.name ?? id
const last = address => address.slice(address.lastIndexOf('.') + 1)

// An ISO 8601 duration in words: P3D is "3 days". What is not understood
// stays as it is written.
export function duration(value) {
  const match = /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value)
  const words = ['year', 'month', 'week', 'day', 'hour', 'minute', 'second']
  const parts = (match?.slice(1) ?? []).map((count, index) => count ? `${Number(count)} ${words[index]}${Number(count) === 1 ? '' : 's'}` : null).filter(Boolean)
  return parts.length ? parts.join(' ') : String(value)
}

const atOnce = step => step.concurrency === 0 ? 'all at the same time' : (step.concurrency ?? 1) === 1 ? 'one after the other' : `${step.concurrency} at a time`

// Who is in the system, who asks whom for what, and what each unit keeps.
// An arrow comes from a step: the unit that executes the step asks, and the
// unit that executes the procedure answers.
export function systemMap(system) {
  const nodes = [{ id: 'outside', kind: 'outside', label: 'Host' }]
  const edges = []
  const environment = id => list(system.units.get(id)?.units).length > 0
  for (const [id, unit] of system.units) {
    const inside = system.parent.get(id)
    nodes.push({ id, kind: environment(id) ? 'environment' : 'unit', label: unit.name ?? id, at: id, ...(inside ? { inside } : {}) })
  }
  const need = needs(system)
  for (const thing of need.keep) {
    const id = `${thing.unit} keeps ${thing.name}`
    const inside = environment(thing.unit) ? thing.unit : system.parent.get(thing.unit)
    nodes.push({ id, kind: thing.given ? 'given' : 'kept', label: thing.given ? `${thing.name} (must be given)` : thing.name, at: thing.unit, ...(inside ? { inside } : {}) })
    edges.push({ from: thing.unit, to: id, kind: 'keeps' })
  }
  const nobody = procedure => {
    const id = `nobody ${procedure}`
    if (!nodes.some(node => node.id === id)) nodes.push({ id, kind: 'nobody', label: `Nobody: ${procedureName(system, procedure)}`, at: procedure })
    return id
  }
  const drawn = new Set()
  const arrow = (from, to, kind, procedure) => {
    const key = `${from} ${to} ${kind} ${procedure}`
    if (from === to || drawn.has(key)) return
    drawn.add(key)
    edges.push({ from, to, kind, label: procedureName(system, procedure), at: procedure })
  }
  for (const one of need.start) arrow('outside', one.unit ?? nobody(one.procedure), 'starts', one.procedure)
  for (const { id, step } of stepsOf(system)) {
    const asked = [...callsOf(step).map(procedure => ['depends', 'asks', procedure]), ...(typeof step.triggers === 'string' ? [['triggers', 'tells', step.triggers]] : [])]
    for (const [relation, kind, procedure] of asked) {
      for (const unit of system.executors.get(id) ?? []) {
        const answer = ask(system, unit, relation, procedure, true)
        arrow(unit, answer.unit ?? (answer.outside ? 'outside' : nobody(procedure)), kind, procedure)
      }
    }
  }
  const used = edges.some(edge => edge.from === 'outside' || edge.to === 'outside')
  return { view: 'system', of: system.root.id, title: system.root.name ?? system.root.id, nodes: used ? nodes : nodes.slice(1), edges }
}

// The steps of one procedure: where each can go, and the way it takes when
// it fails or when no answer comes in time.
export function procedureFlow(system, id) {
  const procedure = system.procedures.get(id)
  if (!procedure) throw Error(`UNKNOWN_PROCEDURE ${id}`)
  const units = system.executors.get(id) ?? []
  const who = (relation, called) => [...new Set(units.map(unit => {
    const answer = ask(system, unit, relation, called, true)
    return answer.unit ? unitName(system, answer.unit) : answer.outside ? 'outside' : 'nobody'
  }))].join(', ')
  const nodes = []
  const edges = []
  const steps = Object.entries(procedure.steps ?? {})
  for (const [key, step] of steps) {
    const called = callsOf(step)
    const ways = list(step.redirects)
    const kind = key === 'end' ? 'end' : key === 'error' ? 'error'
      : ways.length > 1 ? 'decision' : called.length ? 'call' : step.triggers ? 'trigger' : step.operation ? 'operation' : 'move'
    const parts = []
    if (called.length) parts.push(called.map(one => `${procedureName(system, one)} (${who('depends', one)})`).join(' + '))
    if (step.triggers) parts.push(`${procedureName(system, step.triggers)} (${who('triggers', step.triggers)}), no wait`)
    if (step.each) parts.push(`once per item of ${step.each}, ${atOnce(step)}`)
    else if (called.length > 1) parts.push(atOnce(step))
    if (step.within) parts.push(`waits at most ${duration(step.within)}`)
    const head = step.name ?? key
    nodes.push({ id: `${id}.${key}`, kind, label: parts.length ? `${head}: ${parts.join(' - ')}` : head, at: `${id}.${key}` })
    for (const next of ways) edges.push({ from: `${id}.${key}`, to: `${id}.${next}`, kind: 'next', ...(ways.length > 1 ? { label: next } : {}) })
    const exit = step.error ?? (step.within ? 'error' : null)
    if (exit) edges.push({ from: `${id}.${key}`, to: `${id}.${exit}`, kind: 'fails', label: step.within ? `fails, or no answer in ${duration(step.within)}` : 'fails' })
  }
  // The error step is drawn when a step names it. Without a named exit, a step that fails ends there.
  const reached = new Set(edges.map(edge => edge.to))
  const shown = nodes.filter(node => node.kind !== 'error' || reached.has(node.id) || Object.keys(procedure.steps.error ?? {}).length > 0)
  return { view: 'procedure', of: id, title: procedure.name ?? id, nodes: shown, edges: edges.filter(edge => shown.some(node => node.id === edge.to)) }
}

// One decision: what it is taken on, where each of those comes from, and
// where it can lead.
export function decisionCard(system, address) {
  const one = decisions(system).find(decision => decision.address === address)
  if (!one) throw Error(`NOT_A_DECISION ${address}`)
  const need = needs(system)
  const nodes = [{ id: address, kind: 'decision', label: `${one.definition ?? last(address)} (${one.units.map(unit => unitName(system, unit)).join(', ')})`, at: address }]
  const edges = []
  const add = node => { if (!nodes.some(other => other.id === node.id)) nodes.push(node); return node.id }
  for (const known of one.knows) {
    const place = add({ id: `place ${known.place}`, kind: 'place', label: `${known.name} at ${known.place}` })
    edges.push({ from: place, to: address, kind: 'knows' })
    for (const from of known.from) {
      const source = from.given
        ? add({ id: `asked ${from.given}`, kind: 'asked', label: `given when the procedure is asked for, in ${from.given}` })
        : add({ id: from.step, kind: 'source', at: from.step, label: from.calls
          ? `${last(from.step)}: ${from.calls.map(called => procedureName(system, called)).join(' + ')} (${from.units.map(unit => unit ? unitName(system, unit) : 'nobody').join(', ')})`
          : last(from.step) })
      edges.push({ from: source, to: place, kind: 'knows' })
    }
    if (!known.from.length) edges.push({ from: add({ id: `nothing ${known.place}`, kind: 'nothing', label: 'Nothing writes it' }), to: place, kind: 'knows' })
  }
  for (const name of one.kept) {
    const thing = need.keep.find(kept => kept.name === name && one.units.includes(kept.unit))
    const kept = add({ id: `kept ${name}`, kind: thing?.given ? 'given' : 'kept', label: thing?.given ? `${name} (must be given)` : name })
    edges.push({ from: kept, to: address, kind: 'knows' })
  }
  for (const outcome of one.outcomes) {
    edges.push({ from: address, to: add({ id: `outcome ${outcome}`, kind: 'outcome', label: outcome, at: `${address.slice(0, address.lastIndexOf('.'))}.${outcome}` }), kind: 'leads' })
  }
  return { view: 'decision', of: address, title: one.definition ?? address, nodes, edges }
}

// One run, from its log: who asked whom, in the order it happened, and the
// way each decision went. The edges are in that order.
export function runSequence(system, log) {
  const entries = new Map(log.map(entry => [entry.span_id, entry]))
  const stepOf = entry => system.procedures.get(entry.name.slice(0, entry.name.lastIndexOf('.')))?.steps?.[last(entry.name)]
  const nodes = []
  const edges = []
  const party = id => { if (!nodes.some(node => node.id === id)) nodes.push(id === 'outside' ? { id, kind: 'outside', label: 'Host' } : { id, kind: 'unit', label: unitName(system, id), at: id }); return id }
  for (const [index, entry] of log.entries()) {
    if (system.procedures.has(entry.name)) {
      const parent = entries.get(entry.parent_span_id)
      const from = party(parent ? parent.resource.unit : 'outside')
      const kind = !parent ? 'starts' : stepOf(parent)?.triggers ? 'tells' : 'asks'
      edges.push({ from, to: party(entry.resource.unit), kind, label: procedureName(system, entry.name), at: entry.name, ...(entry.status?.code === 'error' ? { failed: true } : {}) })
      continue
    }
    const step = stepOf(entry)
    if (!step || list(step.redirects).length < 2) continue
    // A decision went to the step that the same execution entered next.
    const next = log.slice(index + 1).find(other => other.parent_span_id === entry.parent_span_id && !system.procedures.has(other.name))
    if (next) edges.push({ from: party(entry.resource.unit), to: entry.resource.unit, kind: 'decided', label: `${last(entry.name)}: ${last(next.name)}`, at: entry.name })
  }
  return { view: 'run', of: log[0]?.trace_id ?? '', title: log[0]?.trace_id ?? 'run', nodes, edges }
}

// The same picture, with the findings of the check on the things they are at.
// A finding at a step, a unit or a procedure that the picture shows is put
// on its node. The others stay in the list of findings.
export function mark(graph, findings) {
  const codes = at => [...new Set(findings.filter(finding => finding.at === at).map(finding => finding.code))]
  return { ...graph, nodes: graph.nodes.map(node => node.at && codes(node.at).length ? { ...node, findings: codes(node.at) } : node) }
}

// Every picture a document gives without being run.
export function views(system) {
  return {
    system: systemMap(system),
    procedures: [...system.procedures.keys()].map(id => procedureFlow(system, id)),
    decisions: decisions(system).map(decision => decisionCard(system, decision.address))
  }
}

// Only generated identifiers reach Mermaid syntax. A character that could be
// read as syntax is written as its code point, so that it stays visible.
export function label(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (!text) throw Error('INVALID_LABEL')
  return text.replace(/[^\p{L}\p{M}\p{N} .,:_()/'?+-]/gu, character => ` U+${character.codePointAt(0).toString(16).toUpperCase()} `)
}

const SHAPES = {
  unit: ['["', '"]'], kept: ['[("', '")]'], given: ['[("', '")]'], outside: ['(["', '"])'], nobody: ['(["', '"])'],
  operation: ['["', '"]'], decision: ['{"', '"}'], call: ['[["', '"]]'], trigger: ['>"', '"]'], move: ['("', '")'], end: ['(("', '"))'], error: ['(("', '"))'],
  place: ['[/"', '"/]'], source: ['[["', '"]]'], asked: ['(["', '"])'], nothing: ['(["', '"])'], outcome: ['("', '")']
}
const ARROWS = { asks: '-->', tells: '-.->', starts: '==>', keeps: '---', next: '-->', fails: '-.->', knows: '-->', leads: '==>' }
const CLASSES = { nobody: 'missing', nothing: 'missing', error: 'missing', given: 'given', outside: 'outside', asked: 'outside' }
const STYLES = {
  missing: 'fill:#fde8e8,stroke:#c0392b,color:#7b1d1d',
  given: 'fill:#fff6d6,stroke:#b7791f,color:#1c1c1c',
  outside: 'fill:#eef2f7,stroke:#64748b,color:#1c1c1c,stroke-dasharray:4 3'
}
const DIRECTIONS = { system: 'LR', procedure: 'TB', decision: 'LR' }

// The Mermaid text of a picture. The same description gives the same text.
export function mermaid(graph) {
  const ids = new Map(graph.nodes.map((node, index) => [node.id, `n${index + 1}`]))
  if (graph.view === 'run') {
    const lines = ['sequenceDiagram']
    for (const node of graph.nodes) lines.push(`  ${node.kind === 'outside' ? 'actor' : 'participant'} ${ids.get(node.id)} as ${label(node.label)}`)
    for (const edge of graph.edges) {
      if (edge.kind === 'decided') lines.push(`  Note over ${ids.get(edge.from)}: decided ${label(edge.label)}`)
      else lines.push(`  ${ids.get(edge.from)}${edge.kind === 'tells' ? '-)' : '->>'}${ids.get(edge.to)}: ${label(edge.label)}${edge.failed ? ' (error)' : ''}`)
    }
    return lines.join('\n')
  }
  const lines = [`flowchart ${DIRECTIONS[graph.view] ?? 'LR'}`]
  const text = node => label(node.findings ? `${node.label} - ${node.findings.join(', ')}` : node.label)
  const write = (node, indent) => {
    if (node.kind === 'environment') {
      lines.push(`${indent}subgraph ${ids.get(node.id)}["${text(node)}"]`)
      for (const inner of graph.nodes) if (inner.inside === node.id) write(inner, `${indent}  `)
      lines.push(`${indent}end`)
    } else {
      const [open, close] = SHAPES[node.kind] ?? SHAPES.unit
      lines.push(`${indent}${ids.get(node.id)}${open}${text(node)}${close}`)
    }
  }
  for (const node of graph.nodes) if (!node.inside) write(node, '  ')
  for (const edge of graph.edges) {
    lines.push(`  ${ids.get(edge.from)} ${ARROWS[edge.kind] ?? '-->'}${edge.label ? `|"${label(edge.label)}"|` : ''} ${ids.get(edge.to)}`)
  }
  for (const [name, style] of Object.entries(STYLES)) {
    const members = graph.nodes.filter(node => (node.findings ? 'missing' : CLASSES[node.kind]) === name).map(node => ids.get(node.id))
    if (members.length) lines.push(`  classDef ${name} ${style}`, `  class ${members.join(',')} ${name}`)
  }
  return lines.join('\n')
}

// The line of each unit, procedure and step in the text of a document, by
// id or address. The YAML parser finds it, for YAML and for JSON.
export function lines(text) {
  const counter = new LineCounter()
  const document = parseDocument(text, { lineCounter: counter })
  const found = new Map()
  const lineOf = node => counter.linePos(node.range[0]).line
  const member = (map, key) => map.items.find(pair => pair.key?.value === key)?.value
  const visit = unit => {
    if (!isMap(unit)) return
    const id = member(unit, 'id')?.value
    if (typeof id === 'string' && !found.has(id)) found.set(id, lineOf(unit))
    const procedures = member(unit, 'procedures')
    for (const item of isSeq(procedures) ? procedures.items : []) {
      const procedure = isMap(item) ? member(item, 'id')?.value : null
      if (typeof procedure !== 'string' || found.has(procedure)) continue
      found.set(procedure, lineOf(item))
      const steps = member(item, 'steps')
      for (const pair of isMap(steps) ? steps.items : []) found.set(`${procedure}.${pair.key.value}`, lineOf(pair.key))
    }
    const units = member(unit, 'units')
    for (const item of isSeq(units) ? units.items : []) visit(item)
  }
  visit(document.contents)
  return found
}

// Words of the document that are written into a Markdown page.
const prose = value => String(value ?? '').replace(/\s+/g, ' ').replace(/</g, '&lt;').trim()
const cell = value => prose(value).replace(/\|/g, '\\|')

// One Markdown page with every picture of a document. `text` is the text of
// the document, for the links to its lines. `runs` are logs to draw, each
// with a title, and `files` are other files to list, each with what it holds.
export function page(system, { source = 'sops.yaml', text = '', findings = [], runs = [], files = [], generator = '' } = {}) {
  const all = views(system)
  const where = text ? lines(text) : new Map()
  const link = address => where.has(address) ? ` [Line ${where.get(address)}](${source}#L${where.get(address)}).` : ''
  const picture = graph => ['```mermaid', mermaid(mark(graph, findings)), '```', '']
  const names = units => units.map(unit => unitName(system, unit)).join(', ') || 'no unit'
  const out = [
    `# ${prose(all.system.title)}: pictures`, '',
    `Drawn from [\`${source}\`](${source})${generator ? ` by \`${generator}\`` : ''}. This page is generated: do not edit it.`, '',
    'A picture adds nothing to the document. The pictures of the system, the procedures and the decisions show what can happen. The picture of a run shows what did happen.', '',
    '## The system', '',
    'Who is in the system, who asks whom for what, and what each unit keeps.', '',
    ...picture(all.system),
    'A thick arrow is asked by the host, the place where the system runs. A solid arrow asks and waits for the answer. A dotted arrow tells and does not wait. A cylinder is kept from one run to the next, and a yellow one must be given before the first run. A red box is a procedure that nobody executes, or a thing the check has a finding at.', ''
  ]
  if (findings.length) {
    out.push('### What the check reports', '', '| Code | Level | At | Detail |', '| --- | --- | --- | --- |')
    for (const finding of findings) out.push(`| \`${finding.code}\` | ${finding.level} | \`${cell(finding.at)}\` | ${cell(finding.detail)} |`)
    out.push('')
  }
  if (all.procedures.length) {
    out.push('## Procedures', '', 'A diamond is a decision: a step with more than one way out. A dotted arrow is the way a step takes when it fails, or when no answer comes in time. A step that fails and names no such way ends the procedure with an error.', '')
    for (const graph of all.procedures) {
      const procedure = system.procedures.get(graph.of)
      out.push(`### ${prose(graph.title)}`, '', `\`${graph.of}\`, executed by ${names(system.executors.get(graph.of) ?? [])}. ${prose(procedure.definition)}${link(graph.of)}`.trim(), '', ...picture(graph))
    }
  }
  if (all.decisions.length) {
    out.push('## Decisions', '', 'What each decision is taken on, where each of those comes from, and where the decision can lead.', '')
    for (const [index, graph] of all.decisions.entries()) {
      const one = decisions(system)[index]
      out.push(`### ${prose(graph.title)}`, '', `\`${graph.of}\`, taken by ${names(one.units)}.${link(graph.of)}`, '')
      if (one.rule) out.push(`Rule: ${prose(one.rule)}${one.details ? ` ${prose(one.details)}` : ''}`, '')
      out.push(...picture(graph))
    }
  }
  if (runs.length) {
    out.push('## One run', '', 'Read from the log of a run. An open arrowhead tells and does not wait.', '')
    for (const run of runs) out.push(`### ${prose(run.title)}`, '', ...picture(runSequence(system, run.log)))
  }
  if (files.length) {
    out.push('## Other formats', '', '| File | Holds |', '| --- | --- |')
    for (const file of files) out.push(`| [\`${file.name}\`](${file.name}) | ${cell(file.holds)} |`)
    out.push('')
  }
  return `${out.join('\n').trimEnd()}\n`
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [file, option] = process.argv.slice(2)
  if (!file) {
    console.error('USAGE node tools/v2/views.mjs <document> [--json]')
    process.exit(2)
  }
  const system = readSystem(file)
  const findings = check(system)
  if (findings.some(finding => finding.code === 'MALFORMED')) {
    console.error(`MALFORMED ${file}: the document does not have the form of version 2.0.0. Run node tools/v2/check.mjs on it.`)
    process.exit(1)
  }
  if (option === '--json') console.log(JSON.stringify(views(system), null, 2))
  else process.stdout.write(page(system, { source: file.split('/').pop(), text: readFileSync(file, 'utf8'), findings: findings.filter(finding => finding.level !== 'report') }))
}
