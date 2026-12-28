// Vectors for "Size of a value" in docs/outcomes.md. The runs use the lock,
// the resource and the catalog of checking.json.
// node tools/size-example.mjs writes them with the results.
import { writeFileSync } from 'node:fs'
import { fixture } from './advanced-example.mjs'
import { digest } from './canonical.mjs'
import { calling, lock, nested, offeredTo, payload, resource } from './checking-example.mjs'
import { catalogDigest, compile } from './plan.mjs'
import { largestValue as bound, size } from './size.mjs'
import { trace } from './trace.mjs'

const from = pointer => ({ from: pointer })
const literal = value => ({ value })
const input = from('/input')
const end = { return: literal(1) }
// A string of so many bytes in its canonical form.
const filled = bytes => 'a'.repeat(bytes - 2)

// A value as it arrives, with its canonical form. The size is the number
// of bytes of that form.
const arriving = ['null', 'true', 'false', '0', '-0', '1.0', '1E3', '1e21', '123456789012345678901', '0.000001', '1e-7', '-12.50',
  '""', '"a"', '"\\u0041"', '"é"', '"\\u00e9"', '"\\ud83d\\ude00"', '"\\ud83d"', '"\\ude00\\ud83d"', '"\\"\\\\\\/"',
  '"\\b\\t\\n\\f\\r"', '"\\u0000\\u001f"', '"\\u007f\\u2028"', '[]', '{}', '[ 1 , 2 ]', '{"b": [1, "é"], "a": {}}',
  '{"10": null, "9": [[], {}], "k\\"": "\\n"}']

const answer = (value, failure) => run => { run.settle(run.claim(), value, failure) }
// Answer every call that is ready, in order.
const answers = (...values) => run => {
  const deliveries = run.read().ready.map(request => run.claim(request))
  deliveries.forEach((delivery, i) => run.settle(delivery, ...[values[i]].flat()))
}
const then = (...acts) => run => { for (const act of acts) act(run) }
// An event that no host records, for a replay to refuse.
const forged = (kind, value, more) => run => ({ kind, delivery: run.claim(), payload: run.store(value), ...more })
const declared = { classification: 'declared', code: 'refused' }

// A call whose input is the input of the run in a list, two bytes more.
const listed = { go: { call: 'free', input: { array: [input] }, success: 'end' }, end }
// Steps that each hold the value before them twice, and call nothing.
const twice = pointer => ({ object: { a: from(pointer), b: from(pointer) } })
const chain = Object.fromEntries([...Array.from({ length: 5 }, (_, i) => ['d' + (i + 1), { input: literal([]),
  aggregate: { state: payload('any'), seed: twice(i ? '/steps/d' + i + '/output' : '/input'), combine: from('/state') },
  success: i < 4 ? 'd' + (i + 2) : 'end' }]), ['end', end]])
// Lists in each other: for each item of the list in the input a result,
// which goes through that list again.
const each = (body, list = '/input/l') => ({ project: { source: from(list), capture: { l: from(list) }, body } })
const again = body => each(body, '/capture/l')
const many = { l: Array(64).fill(0) }
// Two calls whose answers the step puts together.
const map = more => ({ go: { call: 'ask', input: literal([1, 2]), map: { item: payload('any'), join: 'requireAll', maxConcurrency: 2 },
  success: 'end', error: 'end', ...more }, end })
const told = { return: { object: { edge: from('/steps/go/outcome/edge'), classification: from('/steps/go/outcome/classification'),
  code: from('/steps/go/outcome/code') } } }
const loop = { go: { call: 'ask', input, loop: { done: from('/state/done'), maxIterations: 3 },
  success: 'end', exhausted: 'end', error: 'end' }, end }
const ask = { go: { call: 'ask', input, success: 'end', error: 'end', fault: 'end' }, end }
const pay = { go: { call: 'pay', input, success: 'end', fault: 'end' }, end }
const hold = { hold: { wait: { source: 'https://example.org/events', type: 'order.seen', correlation: literal('key'),
  reply: payload('any'), timeoutMs: 1000 }, received: 'end', timeout: 'end' }, end }
const approve = { ok: { approval: { subject: input, permission: 'approve', timeoutMs: 1000 },
  approved: 'end', rejected: 'end', timeout: 'end' }, end }
const reply = value => ({ kind: 'reply', source: 'https://example.org/events', type: 'order.seen', correlation: 'key', value })
const signal = (run, fields) => ({ request: run.read().ready[0].effect, elapsedMs: 5, id: run.read().ready[0].step, ...fields })
// A decision of so many bytes. Only the name of the actor is long.
function decision(run, bytes) {
  const fields = { kind: 'approved', actor: '', permission: 'approve', subject: run.read().ready[0].subject }
  return signal(run, { ...fields, actor: 'a'.repeat(bytes - size(signal(run, fields))) })
}
// A write that is left uncertain, and a report of so many bytes that says
// it was done.
function unsure(run) {
  const delivery = run.claim()
  run.append({ kind: 'uncertain', delivery })
  return delivery
}
const report = bytes => {
  const fields = { key: 'k', status: 'completed', output: '' }
  return { ...fields, output: 'a'.repeat(bytes - size(fields)) }
}

const half = Math.floor(bound / 2)
const first = filled(half)
// The second of two answers, so long that what the step makes of both has
// so many bytes. `made` gives that value for a second answer.
const second = (bytes, made) => filled(bytes - size(made('')) + 2)
const required = value => [first, value]
const state = { done: false, v: first }
const turns = value => ({ state, iterations: 1, error: value })
// Each run: the steps, the input, what the host does, and what a replay
// refuses if it refuses.
const sized = {
  // A value that a binding builds: at the bound and one byte over it.
  'input of a call at the bound': [listed, filled(bound - 2), answer(1)],
  'input of a call one byte over the bound': [listed, filled(bound - 1)],
  'five steps that each hold the value before them twice': [chain, filled(1048565)],
  'four lists in each other that would have two gigabytes': [{ end: { return: each(again(again(again(from('/capture/l'))))) } }, many],
  'value that is too large and nested too deep': [
    { end: { return: { array: [{ array: [from('/input/v')] }, from('/input/s'), from('/input/s')] } } }, { v: nested(127), s: first }],
  // A result that a step puts together.
  'join whose result is one byte over the bound': [map(), 1, answers(first, second(bound + 1, required))],
  'join whose result is too large, with a fault edge': [{ ...map({ fault: 'told' }), told }, 1, answers(first, first)],
  'failed loop whose progress is one byte over the bound': [loop, { done: false },
    then(answer(state), answer(second(bound + 1, turns), declared))],
  // A value that enters, one byte over the bound at each door.
  'input one byte over the bound': [{ end }, filled(bound + 1)],
  'output one byte over the bound, recorded as a success': [ask, 1, forged('succeeded', filled(bound + 1))],
  'declared error one byte over the bound, recorded as declared': [ask, 1, forged('failed', filled(bound + 1), declared)],
  'status report one byte over the bound, recorded as evidence': [pay, { id: 'k' },
    run => ({ kind: 'succeeded', delivery: unsure(run), payload: run.store(report(bound + 1).output), evidence: run.store(report(bound + 1)) }),
    'INVALID_EVIDENCE'],
  'reply one byte over the bound': [hold, 1, run => forged('succeeded', signal(run, reply(filled(bound + 1))))(run)],
  'decision one byte over the bound': [approve, 1, run => forged('succeeded', decision(run, bound + 1))(run), 'WRONG_SIGNAL']
}

// A payload in the file: its text, or the text around one run of the
// letter `a` and the length of that run.
const marker = 'a'.repeat(64)
function described(bytes) {
  const text = bytes.toString()
  const start = text.indexOf(marker)
  if (start < 0) return text
  let stop = start
  while (text[stop] === 'a') stop++
  if (text.indexOf(marker, stop) >= 0) throw Error('TWO_RUNS')
  return { before: text.slice(0, start), fill: stop - start, after: text.slice(stop) }
}
export const written = payload => typeof payload === 'string' ? payload : payload.before + 'a'.repeat(payload.fill) + payload.after

export function vectors() {
  const sources = new Map([[JSON.parse(resource).$id, Buffer.from(resource)]])
  const measures = arriving.map(text => {
    const canonical = digestText(JSON.parse(text))
    return { text, canonical, bytes: size(JSON.parse(text)) }
  })
  const runs = Object.entries(sized).map(([name, [steps, value, act = () => {}, refusal = 'INVALID_PAYLOAD']]) => {
    const doc = calling(steps)
    const operations = offeredTo(doc)
    const own = operations.length > 4 && { catalog: operations }
    const { bundle } = compile(JSON.stringify(doc), { catalog: operations, catalogIntegrity: catalogDigest(operations), lock, sources })
    const run = fixture(value, bundle, digest('checking deployment'), { sources, record: true })
    let history = run.history
    const stored = () => Object.fromEntries([...run.payloads].map(([key, bytes]) => [key, described(bytes)]))
    try {
      const event = act(run)
      if (event) history = { ...history, events: [...history.events, { ...event, sequence: history.events.length + 1 }] }
      const expected = run.fold(history, run.admission, run.payloads)
      if (event) throw Error(name + ' was accepted')
      if (expected.status === 'pending') throw Error(name + ' is pending')
      // Each edge with the pointers that the step read, as in docs/trace.md.
      return { name, document: doc, ...own, history, payloads: stored(), expected, trace: trace(run.fold, history, run.admission, run.payloads) }
    } catch ({ message }) {
      if (message !== refusal) throw Error(name + ': ' + message)
      return { name, document: doc, ...own, history, payloads: stored(), error: message }
    }
  })
  return { bound, measures, runs }
}
// The text that a digest is taken of.
function digestText(value) {
  const ordered = value => Array.isArray(value) ? value.map(ordered) : value && typeof value === 'object' ?
    Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])])) : value
  return JSON.stringify(ordered(value))
}

if (import.meta.main) writeFileSync(new URL('../conformance/sizes.json', import.meta.url), JSON.stringify(vectors(), null, 2) + '\n')
