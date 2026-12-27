// Explain a run from its record. See docs/trace.md.
// node tools/trace.mjs PLAN.json RUN.json [--values]
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { advancedReplay, recordedTransition } from './advanced.mjs'

// `replay` comes from advancedReplay. Values stay out unless the caller asks.
export function trace(replay, history, admission, payloads, { values = false } = {}) {
  const entries = []
  replay(history, admission, payloads, { onEdge: ({ reads, ...entry }) => entries.push({ ...entry,
    reads: reads.map(({ pointer, digest, value }) => ({ pointer, digest, ...(values && { value }) })) }) })
  return entries
}

// The events a writer commits together with the next external event.
export function pendingTransitions(replay, history, admission, payloads) {
  const events = []
  replay(history, admission, payloads, { onEdge(entry, { pending }) {
    if (pending) events.push({ kind: 'transition', ...recordedTransition(entry) })
  } })
  return events
}

export const renderTrace = entries => entries.map(({ step, itemPath, edge, reads }) => {
  const read = ({ pointer, digest, value }) =>
    ' ' + pointer + '=' + digest + (value === undefined ? '' : ' ' + JSON.stringify(value))
  return step + itemPath.map(i => '[' + i + ']').join('') + ' -> ' + edge + reads.map(read).join('') + '\n'
}).join('')

if (import.meta.main) {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { values: { type: 'boolean' } } })
  if (positionals.length !== 2) throw Error('Expected PLAN.json RUN.json [--values]')
  const [bundle, { history, payloads }] = positionals.map(path => JSON.parse(readFileSync(path)))
  const { planExample } = await import('./plan-example.mjs')
  // The header doubles as admission here. A host must use its own trusted copy.
  const { events, ...admission } = history
  const bytes = new Map(Object.values(payloads).map(text =>
    ['sha256-' + createHash('sha256').update(text).digest('hex'), Buffer.from(text)]))
  const replay = advancedReplay(bundle, planExample().sources)
  process.stdout.write(renderTrace(trace(replay, history, admission, bytes, values)))
}
