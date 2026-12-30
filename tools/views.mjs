import { analyze } from './bindings.mjs'

// Only generated identifiers reach Mermaid syntax. Make syntax-bearing input
// visible as code points, including line breaks, quotes and Markdown fences.
function label(value) {
  if (typeof value !== 'string' || !value.trim()) throw Error('INVALID_LABEL')
  return value.replace(/[^\p{L}\p{M}\p{N} .,:_()-]/gu,
    c => ' U+' + c.codePointAt(0).toString(16).toUpperCase() + ' ')
}

export function views(graph, { controlDirection = 'LR' } = {}) {
  if (!['LR','TB'].includes(controlDirection)) throw Error('INVALID_DIRECTION')
  const reads = []
  analyze(graph, read => reads.push(read))
  const names = Object.keys(graph.steps).sort()
  const labels = new Map([['input','Workflow input']])
  const edges = { control: [], lineage: [], ports: [] }
  for (const name of names) {
    const step = graph.steps[name]
    const id = 's_' + name
    const map = step.map ? ' (0..N, ' + label(step.map.join) + ')' : ''
    labels.set(id, label(step.actor) + ' : ' + label(step.label) + map)
    for (const exit of step.exits) edges.control.push([id, 's_' + exit.target, label(exit.label)])
    for (const port of new Set(step.ports ?? (step.port === undefined ? [] : [step.port]))) {
      if (typeof port !== 'string' || !/^[a-z][A-Za-z0-9]*$/.test(port)) throw Error('INVALID_PORT')
      labels.set('p_' + port, 'Port : ' + port)
      edges.ports.push([id, 'p_' + port, 'requires'])
    }
  }
  for (const { consumer, parts } of reads) {
    if (parts[0] === 'entry') {
      const text = label(parts.join('.'))
      for (const name of names)
        if (graph.steps[name].exits.some(exit => exit.target === consumer))
          edges.lineage.push(['s_' + name, 's_' + consumer, text])
      continue
    }
    const source = parts[0] === 'input' ? 'input' : 's_' + parts[1]
    edges.lineage.push([source, 's_' + consumer, label(parts.slice(parts[0] === 'input' ? 1 : 2).join('.') || 'input')])
  }

  function render(kind) {
    const ids = new Set(kind === 'control' ? names.map(name => 's_' + name) : [])
    const links = edges[kind].map(([a,b,text]) => {
      ids.add(a)
      ids.add(b)
      return '  ' + a + ' -->|"' + text + '"| ' + b
    })
    const nodes = [...ids].sort().map(id => '  ' + id + '["' + labels.get(id) + '"]')
    return ['flowchart ' + (kind === 'control' ? controlDirection : 'LR'), ...nodes, ...links.sort()].join('\n')
  }
  return Object.fromEntries(Object.keys(edges).map(kind => [kind, render(kind)]))
}
