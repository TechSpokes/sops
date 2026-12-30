// Seeded random workflows for property tests. See docs/generated.md.
// node tools/generate-workflows.mjs [--grammar V] [--count N] [--seed S] [--orders K] [--emit FILE] [--results FILE]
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
function bindings({ below, chance, pick }, seen, extra = () => undefined) {
  const outputs = suffix => seen.map(step => '/steps/' + step + '/output' + suffix)
  const source = () => pick(['/input', '/input', '/input/a', ...outputs(''), ...outputs('/0'),
    ...(chance(.03) ? ['/steps/nope/output', '/item', '/input/~2', '', '/steps/s0/error'] : [])])
  const boolean = () => {
    if (chance(.6)) return { from: pick(['/input/t', '/input/f']) }
    if (chance(.8)) return { from: seen.length ? pick(outputs('/ok')) : '/input/t' }
    return { value: pick([true, false, 0, 'true']) }
  }
  const object = () => {
    const later = extra()
    if (later) return later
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
const labels = ['success', 'error', 'then', 'else', 'exhausted', 'fault']

// Grammar 1.2.0 adds fault edges, route steps and reads of outcomes. Any step
// name or edge can be a key, so some routes are rejected.
const edgeNames = ['success', 'error', 'fault', 'exhausted', 'then', 'else']
const formsWithOutcomes = [
  ...forms.map(({ weight, build }) => ({ weight, build(context) {
    const step = build(context)
    if (step.error && context.rnd.chance(.5)) step.fault = context.target()
    return step
  } })),
  { weight: 25, build({ rnd, names, target, i }) {
    const { pick, chance, below } = rnd
    // Every path completes the first step, so most reads name it.
    const step = names[chance(.8) ? 0 : below(i)]
    const constant = [[{ from: '/input/title' }, ['t', 'T', ' t']], [{ value: pick(['t', 't', 1]) }, ['t']]]
    const [route, keys] = pick(!i ? constant : [...constant,
      [{ from: '/steps/' + step + '/outcome/edge' }, edgeNames],
      [{ from: '/steps/' + step + '/outcome/code' }, ['unresolved']],
      [{ from: '/entry/edge' }, edgeNames],
      [{ from: '/entry/step' }, names.slice(0, i)]])
    const cases = {}
    for (let n = 1 + below(3); n > 0; n--) cases[pick(keys)] = target()
    return { route, cases, ...(chance(.85) && { else: target() }) }
  } }
]
const outcomeReads = ({ chance, pick }, completed, i) => () => {
  if (!chance(i ? .35 : .04)) return
  const step = completed.length ? chance(.8) ? completed[0] : pick(completed) : 'nope'
  const pointer = !i || chance(.4) ? '/entry' : '/steps/' + step + '/outcome'
  return { object: { o: { from: pointer + pick(['', '', '/edge', '/value', '/code']) } } }
}

function select(rnd, table) {
  let left = rnd.below(table.reduce((sum, form) => sum + form.weight, 0))
  return table.find(form => (left -= form.weight) < 0)
}

const targets = step => [...labels.map(label => step[label]), ...Object.values(step.cases ?? {})].filter(Boolean)

function workflow(rnd, grammar) {
  const later = grammar !== '1.1.0'
  const table = later ? formsWithOutcomes : forms
  const names = Array.from({ length: 2 + rnd.below(6) }, (_, i) => 's' + i)
  const steps = {}
  const seen = []
  const scope = i => bindings(rnd, later && rnd.chance(.6) ? [] : seen, later ? outcomeReads(rnd, names.slice(0, i), i) : undefined)
  names.forEach((name, i) => {
    const target = () => rnd.pick([...names.slice(i + 1), 'end', 'bad'])
    const following = names[i + 1] ?? 'end'
    const edges = { success: rnd.chance(.7) ? following : target(), error: target() }
    const step = select(rnd, table).build({ rnd, bind: scope(i), edges, following, target, names, i })
    steps[name] = step
    if (!step.decide && !step.route) seen.push(name)
  })
  steps.end = { return: later && rnd.chance(.5) ? scope(names.length).object() :
    { object: { r: { from: rnd.chance(.8) ? '/input' : bindings(rnd, seen).source() } } } }
  steps.bad = { fail: 'unresolved', payload: { value: { reason: 'x' } } }
  // Usually drop unreachable steps. The rest must be rejected.
  if (rnd.chance(.95)) {
    const live = new Set([names[0]])
    for (const id of live) for (const target of targets(steps[id])) live.add(target)
    for (const id of Object.keys(steps)) if (!live.has(id)) delete steps[id]
  }
  return { schemaVersion: grammar, id: 'https://example.org/workflows/generated/1',
    provides: { contract: 'https://contracts.example.org/review/1', operation: 'reviewChecklist',
      input: ref('checklist'), output: ref('report'), errors: { unresolved: ref('unresolved') },
      interaction: 'requestReply', permissions: review.permissions, cancellation: 'cooperative',
      effects: review.effects, idempotency: review.idempotency },
    requires: { [call]: { contract: review.contract, operation: review.operation } },
    start: names[0], steps }
}

export function generate(seed, grammar = '1.1.0') {
  const rnd = random(seed)
  const text = JSON.stringify(workflow(rnd, grammar))
  const requirements = Array.from({ length: rnd.below(4) }, (_, id) => ({ id }))
  return { text, input: { title: 't', a: rnd.pick([1, { ok: true }, [1]]), t: true, f: false, requirements }, seed }
}

// The first letter of a seed tells the grammar.
const prefixes = new Map([['1.1.0', 'q'], ['1.2.0', 'r']])
export const cases = (count, seed = 1, grammar = '1.1.0') =>
  Array.from({ length: count }, (_, i) => generate(prefixes.get(grammar) + seed + '.' + i, grammar))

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
    if (status !== 'pending') return { terminal: JSON.stringify([status, value]), issued: issued.sort(), host }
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
  const byIssued = Map.groupBy(runs, r => r.issued.join(' '))
  return { seed: item.seed, revision: bundle.revision, terminals: unique(runs.map(r => r.terminal)),
    issued: [...byIssued.keys()].sort(),
    // The same answers in another order must end the same way.
    consistent: [...byIssued.values()].every(group => unique(group.map(r => r.terminal)).length === 1) }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { count: { type: 'string', default: '300' },
    seed: { type: 'string', default: '1' }, grammar: { type: 'string', default: '1.1.0' }, orders: { type: 'string', default: '6' },
    emit: { type: 'string' }, results: { type: 'string' } } })
  const number = name => {
    const value = Number(values[name])
    if (!Number.isSafeInteger(value) || value < 1) throw Error('INVALID_OPTION ' + name)
    return value
  }
  const lines = list => list.map(item => JSON.stringify(item) + '\n').join('')
  const selected = cases(number('count'), number('seed'), values.grammar)
  if (values.emit) writeFileSync(values.emit, lines(selected))
  const orders = number('orders')
  const results = selected.map(item => examine(item, orders))
  if (values.results) writeFileSync(values.results, lines(results))
  const accepted = results.filter(r => r.revision)
  console.log({ generated: results.length, accepted: accepted.length,
    resultDependsOnOrder: accepted.filter(r => r.terminals.length > 1).length,
    callsDependOnOrder: accepted.filter(r => r.issued.length > 1).length })
}
