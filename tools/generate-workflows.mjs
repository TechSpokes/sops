// Seeded random workflows for property tests. See docs/generated.md.
// node tools/generate-workflows.mjs [--count N] [--seed S] [--orders K] [--emit FILE] [--results FILE]
import { writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { compilePlan } from './plan.mjs'
import { planExample } from './plan-example.mjs'
import { fixture } from './advanced-example.mjs'

const deps = planExample()
const review = deps.catalog.find(op => op.operation === 'reviewRequirement')
const ref = name => ({ $ref: 'https://schemas.example.org/' + name + '/1' })
const STEP_LIMIT = 2000

// FNV-1a over UTF-8 with a finalizer. Every implementation must reproduce it.
export function mix(text) {
  let h = 2166136261
  for (const byte of Buffer.from(text)) h = Math.imul(h ^ byte, 16777619) >>> 0
  h ^= h >>> 16
  h = Math.imul(h, 0x45d9f3b) >>> 0
  h ^= h >>> 16
  return h >>> 0
}

// Xorshift. Each case owns its stream, so any case can be rebuilt alone.
export function random(seed) {
  let state = mix(seed) || 1
  const next = () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 2 ** 32
  }
  const below = n => Math.floor(next() * n)
  return { below, chance: p => next() < p, pick: list => list[below(list.length)] }
}

// The answer depends only on the seed and the occurrence, never on time or order.
export function answer(seed, { step, itemPath }) {
  const h = mix(seed + '|' + step + '|' + itemPath.join(','))
  const n = (h >>> 9) % 7
  const share = h % 100
  if (share < 70) return { value: { ok: (h >>> 8) % 2 === 0, n, list: [{ ok: true }, { ok: false }] } }
  if (share < 90) return { value: { n }, failure: { code: 'unresolved', classification: 'declared' } }
  return { value: {}, failure: { code: 'F' + n, classification: 'permanent' } }
}

// Bindings include reads, literals and scopes that a compiler must reject.
function bindings({ below, chance, pick }, seen) {
  const outputs = suffix => seen.map(step => '/steps/' + step + '/output' + suffix)
  const source = () => pick(['/input', '/input', '/input/a', ...outputs(''), ...outputs('/0'),
    ...(chance(.03) ? ['/steps/nope/output', '/item', '/input/~2', '', '/steps/s0/error'] : [])])
  const boolean = () => {
    if (chance(.6)) return { from: pick(['/input/t', '/input/f']) }
    if (chance(.8)) return { from: seen.length ? pick(outputs('/ok')) : '/input/t' }
    return { value: pick([true, false, 0, 'true']) }
  }
  const object = () => {
    if (chance(.8)) return { from: pick(['/input', ...outputs('')]) }
    if (chance(.5)) return { object: { x: { from: source() }, y: { value: pick([1, null, 'é', { k: [1] }]) } } }
    return { choose: { when: boolean(), then: { from: '/input' }, else: { value: {} } } }
  }
  const list = () => {
    if (chance(.6)) return { from: '/input/requirements' }
    if (chance(.4)) return { array: Array.from({ length: below(4) }, object) }
    return { project: { source: { from: pick(['/input/requirements', ...outputs('/list')]) },
      capture: { c: { from: '/input/a' } },
      body: pick([{ from: '/item' },
        { object: { i: { from: '/index' }, c: { from: '/capture/c' }, o: { from: '/item' } } }]) } }
  }
  return { source, boolean, object, list }
}

// One entry per step form. To cover a new form, add an entry. Entries for a
// later grammar go in their own table, so the cases of this one stay the same.
const call = 'rev'
const join = ({ below, pick }) => ({ join: pick(['collect', 'requireAll']), maxConcurrency: 1 + below(3) })
const forms = [
  { weight: 22, build: ({ bind, edges }) => ({ call, input: bind.object(), ...edges }) },
  { weight: 20, build: ({ rnd, bind, edges }) =>
    ({ call, input: bind.list(), map: { item: ref('requirement'), ...join(rnd) }, ...edges }) },
  { weight: 20, build: ({ rnd, bind, edges }) => {
    const branches = ['b', 'a', 'c'].slice(0, 1 + rnd.below(3))
    return { parallel: Object.fromEntries(branches.map(name => [name, { call, input: bind.object() }])),
      ...join(rnd), ...edges }
  } },
  { weight: 12, build: ({ rnd, bind, edges, target }) => ({ call, input: bind.object(),
    loop: { done: rnd.pick([{ from: '/state/ok' }, { value: false }, { value: true }]), maxIterations: rnd.below(4) },
    exhausted: target(), ...edges }) },
  { weight: 16, build: ({ bind, following, target }) =>
    ({ decide: bind.boolean(), then: following, else: target() }) },
  { weight: 10, build: ({ rnd, bind, edges }) => ({ input: bind.list(),
    aggregate: rnd.chance(.3) ? 'flattenOne' : { state: ref('report'), seed: { value: { z: 0 } },
      combine: rnd.pick([{ from: '/item' }, { from: '/state' },
        { object: { p: { from: '/state' }, i: { from: '/index' } } }]) },
    success: edges.success }) }
]
const labels = ['success', 'error', 'then', 'else', 'exhausted']

function select(rnd, table) {
  let left = rnd.below(table.reduce((sum, form) => sum + form.weight, 0))
  return table.find(form => (left -= form.weight) < 0)
}

function workflow(rnd) {
  const names = Array.from({ length: 2 + rnd.below(6) }, (_, i) => 's' + i)
  const steps = {}
  const seen = []
  names.forEach((name, i) => {
    const target = () => rnd.pick([...names.slice(i + 1), 'end', 'bad'])
    const following = names[i + 1] ?? 'end'
    const edges = { success: rnd.chance(.7) ? following : target(), error: target() }
    const step = select(rnd, forms).build({ rnd, bind: bindings(rnd, seen), edges, following, target })
    steps[name] = step
    if (!step.decide) seen.push(name)
  })
  steps.end = { return: { object: { r: { from: rnd.chance(.8) ? '/input' : bindings(rnd, seen).source() } } } }
  steps.bad = { fail: 'unresolved', payload: { value: { reason: 'x' } } }
  // Usually drop unreachable steps. The rest must be rejected.
  if (rnd.chance(.95)) {
    const live = new Set([names[0]])
    for (const id of live) for (const label of labels) if (steps[id][label]) live.add(steps[id][label])
    for (const id of Object.keys(steps)) if (!live.has(id)) delete steps[id]
  }
  return { schemaVersion: '1.1.0', id: 'https://example.org/workflows/generated/1',
    provides: { contract: 'https://contracts.example.org/review/1', operation: 'reviewChecklist',
      input: ref('checklist'), output: ref('report'), errors: { unresolved: ref('unresolved') },
      interaction: 'requestReply', permissions: review.permissions, cancellation: 'cooperative',
      effects: review.effects, idempotency: review.idempotency },
    requires: { [call]: { contract: review.contract, operation: review.operation } },
    start: names[0], steps }
}

export function generate(seed) {
  const rnd = random(seed)
  const text = JSON.stringify(workflow(rnd))
  const requirements = Array.from({ length: rnd.below(4) }, (_, id) => ({ id }))
  return { text, input: { title: 't', a: rnd.pick([1, { ok: true }, [1]]), t: true, f: false, requirements }, seed }
}

export const cases = (count, seed = 1) => Array.from({ length: count }, (_, i) => generate('q' + seed + '.' + i))

// Any exception without a leading code is a defect in the compiler.
export function compile({ text }) {
  try {
    return { bundle: compilePlan(text, deps) }
  } catch (error) {
    const code = /^[A-Z][A-Z_]+(?= |$)/.exec(error.message)?.[0]
    if (!code) throw error
    return { code }
  }
}

// Order 0 settles the oldest call first and order 1 the newest. Later orders
// also choose at random whether to claim the next member or settle one.
export function run(bundle, { input, seed }, order) {
  const rnd = random(seed + '#' + order)
  const host = fixture(input, bundle)
  const open = []
  const issued = []
  for (let step = 0; step < STEP_LIMIT; step++) {
    const { status, value, ready } = host.read()
    if (status !== 'pending') return { terminal: JSON.stringify([status, value]), issued: issued.sort() }
    if (!ready.length && !open.length) throw Error('STUCK ' + seed + ' order ' + order)
    const claims = ready.length && (order < 2 || !open.length || rnd.below(open.length + 1) === open.length)
    if (claims) {
      issued.push(ready[0].step + JSON.stringify(ready[0].itemPath))
      open.push(host.claim(ready[0]))
    } else {
      const [delivery] = open.splice(order === 0 ? 0 : order === 1 ? -1 : rnd.below(open.length), 1)
      const { value, failure } = answer(seed, delivery)
      host.settle(delivery, value, failure)
    }
  }
  throw Error('UNBOUNDED ' + seed + ' order ' + order)
}

// The full record for one case. `terminals` has one entry when order is irrelevant.
export function examine(item, orders) {
  const { code, bundle } = compile(item)
  if (code) return { seed: item.seed, code }
  const runs = Array.from({ length: orders }, (_, order) => run(bundle, item, order))
  const unique = list => [...new Set(list)].sort()
  return { seed: item.seed, revision: bundle.revision, terminals: unique(runs.map(r => r.terminal)),
    issued: unique(runs.map(r => r.issued.join(' '))) }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { count: { type: 'string', default: '300' },
    seed: { type: 'string', default: '1' }, orders: { type: 'string', default: '6' },
    emit: { type: 'string' }, results: { type: 'string' } } })
  const number = name => {
    const value = Number(values[name])
    if (!Number.isSafeInteger(value) || value < 1) throw Error('INVALID_OPTION ' + name)
    return value
  }
  const lines = list => list.map(item => JSON.stringify(item) + '\n').join('')
  const selected = cases(number('count'), number('seed'))
  if (values.emit) writeFileSync(values.emit, lines(selected))
  const orders = number('orders')
  const results = selected.map(item => examine(item, orders))
  if (values.results) writeFileSync(values.results, lines(results))
  const accepted = results.filter(r => r.revision)
  console.log({ generated: results.length, accepted: accepted.length,
    resultDependsOnOrder: accepted.filter(r => r.terminals.length > 1).length,
    callsDependOnOrder: accepted.filter(r => r.issued.length > 1).length })
}
