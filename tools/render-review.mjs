import { readFileSync, writeFileSync } from 'node:fs'
import { views } from './views.mjs'
import { advanced, coffee, review, support } from './example-graphs.mjs'

const examples = [
  ['advanced', 'Advanced workflow', advanced(), 'The loop and named join each occupy one node. Follow each step link to see its bindings.'],
  ['support', 'Support request', support(), 'Each case of a route is one edge. The entry record reads from every step that leads to its reader.'],
  ['review', 'Repeated review', review(), 'The map is collapsed. Its label gives the possible item count and join policy.'],
  ['coffee', 'Coffee shop', coffee(), 'The draft passes the entire order context to each call. Both ticket requests are shown. The payment error edge represents the draft’s _on_failure spelling.']
]
for (const [slug, title, { graph, links }, note] of examples) {
  const diagrams = views(graph, { controlDirection: slug === 'review' ? 'LR' : 'TB' })
  const lines = ['# ' + title, '', 'Possible paths in the definition. Individual execution traces are separate.', '', note, '']
  for (const [view, heading] of Object.entries({ control: 'Control flow', lineage: 'Data lineage', ports: 'Required ports' })) {
    lines.push('## ' + heading, '', '```mermaid', diagrams[view], '```', '')
  }
  lines.push('## Step definitions', '', '| Step | Owner | Source |','| --- | --- | --- |')
  const safe = text => text.replace(/[^\p{L}\p{N} .-]/gu, ' ')
  for (const key of Object.keys(graph.steps).sort()) {
    const { actor, label } = graph.steps[key]
    lines.push('| ' + safe(label) + ' | ' + safe(actor) + ' | [s_' + key + '](' + links[key] + ') |')
  }
  const output = new URL('../docs/' + slug + '-views.md', import.meta.url)
  const markdown = lines.join('\n') + '\n'
  if (process.argv.includes('--check')) {
    if (readFileSync(output,'utf8').replaceAll('\r\n','\n') !== markdown) throw Error('STALE_SNAPSHOT ' + slug)
  } else writeFileSync(output, markdown)
}
