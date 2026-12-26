import { readFileSync, writeFileSync } from 'node:fs'
import { views } from './views.mjs'

const source = new URL('../examples/graphs/review.json', import.meta.url)
const diagrams = views(JSON.parse(readFileSync(source)))
const lines = ['# Repeated review', '',
  'Generated from the [review graph](../examples/graphs/review.json). These are possible paths, not a run trace.', '']
for (const [view, title] of Object.entries({ control: 'Control flow', lineage: 'Data lineage', ports: 'Required ports' })) {
  lines.push('## ' + title, '', '```mermaid', diagrams[view], '```', '')
}
const output = new URL('../docs/review-views.md', import.meta.url)
const markdown = lines.join('\n')
if (process.argv.includes('--check')) {
  if (readFileSync(output,'utf8').replaceAll('\r\n','\n') !== markdown) throw Error('STALE_SNAPSHOT')
} else writeFileSync(output, markdown)
