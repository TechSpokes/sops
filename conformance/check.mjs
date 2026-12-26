import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { begin, transition } from '../tools/recovery.mjs'

const cwd = new URL('.', import.meta.url)
const load = name => JSON.parse(readFileSync(new URL(name, cwd)))
const branch = load('branch.json')
const suite = load('transitions.json')
assert.equal(branch.version, '1.0.0')
assert.equal(suite.version, branch.version)
const cases = [...branch.cases, ...suite.cases]
const published = cases.length
function add(id, plan, prior, event, state = prior, effects = [], error) {
  cases.push({ id, plan, prior, event, expected: { state, effects, errors: error ? [error] : [] } })
}

// Enumerate reachable snapshots and resume each independently, including
// observations from earlier deliveries. The #6 model supplies a third oracle.
const keys = { execution: 'run', effect: 'write' }
const initial = begin(keys.execution, keys.effect)
const snapshots = new Set([JSON.stringify(initial), JSON.stringify({ ...initial, version: Number.MAX_SAFE_INTEGER })])
const start = cases.length
for (const snapshot of snapshots) {
  const prior = JSON.parse(snapshot)
  const { attempt, deliveries, version } = prior
  const current = { attempt, delivery: deliveries.at(-1) ?? 'none' }
  const events = [
    { kind: 'claim', delivery: 'd' + (attempt + 1) },
    { kind: 'claim', delivery: 'd1' }, { kind: 'claim', delivery: '' },
    { kind: 'cancel' }, { kind: 'cancel', effect: 'other' },
    { kind: 'unknown', ...current }, { kind: 'fencedNotStarted', ...current },
    { kind: 'confirmed', ...current, receipt: 'ok' },
    { kind: 'confirmed', ...current, receipt: '' },
    { kind: 'confirmed', ...current, receipt: 'other' },
    { kind: 'confirmed', attempt: 1, delivery: 'd1', receipt: 'ok' }
  ]
  for (const observation of events) {
    const event = { ...keys, ...observation }
    let next
    try {
      next = transition(prior, event)
    } catch (error) {
      next = { state: prior, effects: [], error: error.message }
    }
    add('recovery-' + cases.length, { kind: 'write' }, prior, event, next.state, next.effects, next.error)
    if (version < 9) snapshots.add(JSON.stringify(next.state))
  }
}
const recovery = cases.length - start

// Independently derive the joined result from input positions, never arrival order.
const values = ['A','B','C','D','E','F']
let orders = 0
function permute(prefix, rest) {
  if (rest.length) {
    for (const i of rest) permute([...prefix, i], rest.filter(j => i !== j))
    return
  }
  orders++
  let slots = values.map(() => null)
  for (const index of prefix) {
    const plan = { kind: 'join' }
    const event = { index, value: values[index] }
    const prior = { slots }
    slots = slots.with(index, event.value)
    const effects = index === prefix.at(-1) ? [{ joined: values }] : []
    const id = 'order-' + prefix.join('') + '-' + index
    add(id, plan, prior, event, { slots }, effects)
    add(id + '-duplicate', plan, { slots }, event)
    add(id + '-conflict', plan, { slots }, { index, value: 'other' }, undefined, [], 'CONFLICT')
  }
}
permute([], [...values.keys()])
assert.equal(orders, 720)
for (const index of [-1, 1]) add('index-' + index, { kind: 'join' }, { slots: [null] },
  { index, value: 'x' }, undefined, [], 'INVALID_INDEX')

const numbers = ['-9007199254740991','-10','-2','0','2','10','9007199254740991']
const times = ['0001-01-01T00:00:00.000Z','1999-12-31T23:59:59.999Z','2000-01-01T00:00:00.000Z',
  '2000-02-29T00:00:00.000Z','2000-02-29T00:00:00.001Z','9999-12-31T23:59:59.999Z']
for (const [kind, ordered, invalid] of [
  ['integer', numbers, ['-9007199254740992','9007199254740993','-0','01','+1','1.0','1e2',' 1',1,null]],
  ['time', times, ['0000-01-01T00:00:00.000Z','2100-02-29T00:00:00.000Z','2000-04-31T00:00:00.000Z',
    '2000-01-01T24:00:00.000Z','2000-01-01T00:00:60.000Z','2000-01-01T00:00:00Z',
    '2000-01-01T00:00:00.000+00:00',null]]
]) {
  ordered.forEach((value,i) => ordered.forEach((threshold,j) =>
    add(kind + '-' + i + '-' + j, { kind, threshold }, {}, { value }, { reached: i >= j })))
  for (const bad of invalid) {
    for (const [value, threshold] of [[bad, ordered[0]], [ordered[0], bad]])
      add(kind + '-invalid-' + cases.length, { kind, threshold }, {}, { value }, undefined, [], 'INVALID_VALUE')
  }
}

const negative = branch.negative
cases.push(negative)
assert.equal(new Set(cases.map(c => c.id)).size, cases.length)
function run(batch) {
  const input = JSON.stringify({ version: suite.version, cases: batch.map(({ plan, prior, event }) => ({ plan, prior, event })) })
  const execute = (cmd, args) => JSON.parse(execFileSync(cmd, args, { cwd, input, maxBuffer: 32 * 1024 * 1024 }))
  return [execute(process.execPath, ['runner.mts']), execute('cargo', ['run','--quiet','--offline','--locked'])]
}
const [ts, rust] = run(cases)
for (const results of [ts, rust]) assert.equal(results.length, cases.length)
const approved = cases.find(c => c.id === 'approved').expected
cases.forEach(({ id, expected }, i) => {
  assert.deepStrictEqual(rust[i], ts[i], 'Rust vs TypeScript at ' + id)
  if (id === negative.id) {
    assert.deepStrictEqual(ts[i], approved)
    assert.notDeepStrictEqual(ts[i], expected)
  } else assert.deepStrictEqual(ts[i], expected, 'Unexpected result at ' + id)
})

// Each fresh process consumes snapshots emitted by the other implementation.
const paths = [
  ['claim','restart-claimed'], ['restart-claimed','restart-uncertain'],
  ['restart-claimed','blocked'], ['fence','retry'], ['cancel','late-receipt'],
  ['cancel','cancel-fenced'], ['last-first','ordered']
]
const resumed = [rust, ts].flatMap(results => paths.map(([before, after]) => {
  const prior = results[cases.findIndex(c => c.id === before)].state
  const next = cases.find(c => c.id === after)
  assert.deepStrictEqual(prior, next.prior)
  return { ...next, prior }
}))
for (const results of run(resumed)) assert.deepStrictEqual(results, resumed.map(c => c.expected))
console.log({ published, recovery, snapshots: snapshots.size, orders, matched: cases.length - 1,
  restartPaths: paths.length, divergenceDetected: negative.id })
