import test from 'node:test'
import assert from 'node:assert/strict'
import Ajv from 'ajv/dist/2020.js'
import { cases, compile, examine, generate, random, run } from '../tools/generate-workflows.mjs'
import { resolve } from '../tools/offline-resources.mjs'
import { planExample } from '../tools/plan-example.mjs'
import { planGraph } from '../tools/step-shape.mjs'
import { stepTypes } from '../tools/step-types.mjs'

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

// The compiler rejects a document by these types, so they must hold in a run.
test('every outcome a run reads has a form the compiler expects', () => {
  const deps = planExample()
  const ajv = new Ajv({ strict: false })
  for (const resource of resolve(deps.lock, deps.sources).values()) ajv.addSchema(resource)
  const flat = schema => schema.anyOf?.flatMap(flat) ?? [schema]
  // The schemas a path can reach, or none if a locked payload begins there.
  const reach = (schema, [part, ...rest]) => part === undefined ? flat(schema) :
    flat(schema).flatMap(option => option.properties?.[part] ? reach(option.properties[part], rest) : [])
  let reads = 0
  for (const item of generated) {
    const { bundle } = compile(item)
    if (!bundle) continue
    const scopes = stepTypes(bundle.plan, planGraph(bundle.plan))
    const { host } = run(bundle, item, 1)
    host.fold(host.history, host.admission, host.payloads, { onEdge(entry) {
      for (const { pointer, value } of entry.reads) {
        const path = pointer.split('/').slice(1)
        if (path[0] !== 'entry' && path[2] !== 'outcome') continue
        const options = reach(scopes.get(entry.step), path)
        if (!options.length) continue
        reads++
        assert.ok(ajv.validate({ anyOf: options }, value), item.seed + ' ' + pointer)
      }
    } })
  }
  assert.ok(reads > 50, 'only ' + reads)
})

test('a 1.2 case can be rebuilt from its seed alone', () => {
  assert.deepEqual(generate('r1.48', '1.2.0'), generated[48])
})
