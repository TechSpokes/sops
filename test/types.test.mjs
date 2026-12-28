import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { charge } from '../examples/orders/charge.mts'
import { catalogDigest } from '../tools/plan.mjs'
import { planExample } from '../tools/plan-example.mjs'
import { types } from '../tools/types.mjs'

test('the committed types match their catalogs', () => {
  for (const directory of ['plans', 'orders']) {
    const { text, report } = types(planExample(directory))
    assert.equal(text, readFileSync(new URL('../examples/' + directory + '/catalog.d.ts', import.meta.url), 'utf8'))
    assert.deepEqual(report, [])
  }
})

// Render one schema as the input of a synthetic operation.
const id = 'https://schemas.example.org/types/value/1'
function render(schema, more = {}) {
  const uri = 'https://schemas.example.org/types/1'
  const bytes = Buffer.from(JSON.stringify({ $id: uri, $defs: { value: { ...schema, $id: id }, ...more } }))
  const ref = { $ref: id }
  const catalog = [{ contract: 'https://contracts.example.org/types/1', operation: 'use', input: ref, output: ref, errors: {},
    interaction: 'requestReply', permissions: [], cancellation: 'none', effects: 'read', idempotency: 'natural' }]
  const lock = { lockVersion: '1.0.0', entry: 'org.example.types', resources: [{ alias: 'org.example.types', id: uri, retrieval: uri,
    dialect: 'https://json-schema.org/draft/2020-12/schema', version: '1.0.0', imports: [],
    integrity: 'sha256-' + createHash('sha256').update(bytes).digest('hex') }] }
  const { text, report } = types({ catalog, catalogIntegrity: catalogDigest(catalog), lock, sources: new Map([[uri, bytes]]) })
  return { type: /^export type TypesValue1 = (.*)$/m.exec(text)[1], text, report }
}

test('the structural subset has an exact type', () => {
  const text = { type: 'string', minLength: 1 }
  for (const [schema, type] of [
    [text, 'string'],
    [{ type: ['integer', 'null'] }, 'number | null'],
    [{ const: 'a' }, '"a"'],
    [{ enum: ['a', 2, null] }, '"a" | 2 | null'],
    [{ type: 'array', items: { enum: ['a', 'b'] } }, '("a" | "b")[]'],
    [{ type: 'array' }, 'unknown[]'],
    [{ anyOf: [text, { type: 'boolean' }] }, 'string | boolean'],
    [{ type: 'object', additionalProperties: false }, 'Record<string, never>'],
    [{ type: 'object', properties: { 'a-b': text, c: text }, required: ['a-b'], additionalProperties: false }, '{ "a-b": string; c?: string }'],
    [{ type: 'object', required: ['a'] }, '{ a: unknown; [key: string]: unknown }'],
    [{ type: 'object', additionalProperties: text }, '{ [key: string]: string }'],
    [{ type: 'object', properties: { next: { $ref: id } } }, '{ next?: TypesValue1; [key: string]: unknown }']
  ]) assert.deepEqual([render(schema).type, render(schema).report], [type, []])
})

test('a keyword that limits no type and a word that is no keyword are read, not refused', () => {
  // The generator reads the text of a schema. It checks no value.
  assert.deepEqual([render({ type: 'string', format: 'date' })].map(({ type, report }) => [type, report]), [['string', []]])
  assert.deepEqual([render({ type: 'string', 'x-note': 1 })].map(({ type, report }) => [type, report]),
    [['unknown', [{ schema: id + '#', keywords: ['x-note'] }]]])
  const ref = 'https://schemas.example.org/types/missing/1'
  assert.throws(() => render({ $ref: ref }), { message: 'UNRESOLVED_REFERENCE ' + ref })
})

test('anything else is unknown and reported', () => {
  const text = { type: 'string' }
  for (const [schema, type, at, keywords] of [
    [{ allOf: [text] }, 'unknown', '#', ['allOf']],
    [{ type: 'object', patternProperties: { a: text } }, 'unknown', '#', ['patternProperties']],
    [{ type: 'array', prefixItems: [text] }, 'unknown', '#', ['prefixItems']],
    [{ properties: { a: text } }, 'unknown', '#', ['type']],
    [{ type: 'object', anyOf: [text] }, 'unknown', '#', ['anyOf', 'type']],
    [{ type: 'object', properties: { 'a/b': { not: text } }, required: ['a/b'], additionalProperties: false },
      '{ "a/b": unknown }', '#/properties/a~1b', ['not']]
  ]) {
    const result = render(schema)
    assert.deepEqual([result.type, result.report], [type, [{ schema: id + at, keywords }]])
  }
})

test('two identifiers with one name stay apart', () => {
  const twin = { $id: 'https://other.example.org/types/value/1', type: 'boolean' }
  const { text } = render({ type: 'object', properties: { twin: { $ref: twin.$id } }, required: ['twin'], additionalProperties: false }, { twin })
  assert.match(text, /type TypesValue1 = \{ twin: TypesValue1_2 \}/)
  assert.match(text, /type TypesValue1_2 = boolean/)
})

test('a catalog that differs from its digest is refused', () => {
  assert.throws(() => types({ ...planExample(), catalogIntegrity: 'sha256-' }), /CATALOG_DRIFT/)
})

test('the documentation shows the sample handler as it is', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
  const [, shown] = /```ts\n([^]*?)```/.exec(read('docs/types.md'))
  assert.ok(read('examples/orders/charge.mts').endsWith(shown))
})

test('the sample handler answers one business key once', () => {
  const call = businessKey => ({ effect: 'e', attempt: 1, businessKey })
  const first = charge({ order: 'A1', amount: 5 }, call('A1'))
  assert.deepEqual(charge({ order: 'A1', amount: 5 }, call('A1')), first)
  assert.notDeepEqual(charge({ order: 'A2', amount: 5 }, call('A2')), first)
  assert.deepEqual(charge({ order: 'A3', amount: 600_000 }, call('A3')), { error: { code: 'declined', value: { reason: 'over the limit' } } })
})
