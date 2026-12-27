import test from 'node:test'
import assert from 'node:assert/strict'
import { cases, compile, examine, generate, random } from '../tools/generate-workflows.mjs'

const generated = cases(500, 1, '1.2.0')
let results

test('1.2 cases compile or are rejected with a code and always end', () => {
  results = generated.map(item => examine(item, 6))
  const nodes = generated.flatMap(item => compile(item).bundle?.plan.nodes ?? [])
  assert.ok(results.filter(r => r.revision).length > 150)
  assert.ok(nodes.filter(node => node.fault).length > 100)
  assert.ok(nodes.filter(node => node.select && node.type === 'string').length > 40)
  const codes = new Set(results.map(r => r.code))
  for (const code of ['OUTCOME_UNAVAILABLE', 'ENTRY_UNAVAILABLE', 'UNKNOWN_CASE', 'INCOMPLETE_ROUTE', 'TYPE_MISMATCH'])
    assert.ok(codes.has(code), code)
})

test('the same answers give the same 1.2 result under every sampled order', () => {
  assert.deepEqual(results.filter(r => r.consistent === false).map(r => r.seed), [])
  // Only a reader of join progress can tell which members had started.
  const progress = /"\/(entry|steps\/s\d\/outcome)(\/value)?"/
  results.forEach((r, i) => {
    if (r.terminals?.length > 1) assert.match(generated[i].text, progress, r.seed)
  })
})

// Random documents rarely fail twice in one join. These do so often.
test('any order of several failures selects the same end', () => {
  const call = { call: 'rev', input: { from: '/input/requirements' } }
  const base = JSON.parse(generated[0].text)
  const edges = new Set()
  for (let i = 0; i < 150; i++) {
    const seed = 'join.' + i
    const { below, chance, pick } = random(seed)
    const go = { ...call, map: { item: { $ref: 'https://schemas.example.org/requirement/1' },
      join: pick(['requireAll', 'collect']), maxConcurrency: 2 + below(3) }, success: 'end', error: 'end',
      ...(chance(.7) && { fault: 'end' }) }
    const end = { return: { object: { edge: { from: '/entry/edge' } } } }
    const text = JSON.stringify({ ...base, start: 'go', steps: { go, end } })
    const input = { title: 't', requirements: Array.from({ length: 3 + below(4) }, (_, id) => ({ id })) }
    const { terminals } = examine({ seed, text, input }, 8)
    assert.equal(terminals.length, 1, seed)
    edges.add(JSON.parse(terminals[0])[1].edge ?? 'terminated')
  }
  assert.deepEqual([...edges].sort(), ['error', 'fault', 'success', 'terminated'])
})

test('a 1.2 case can be rebuilt from its seed alone', () => {
  assert.deepEqual(generate('r1.48', '1.2.0'), generated[48])
})
