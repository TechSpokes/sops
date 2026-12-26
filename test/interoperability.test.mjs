import test from 'node:test'
import assert from 'node:assert/strict'
import { inspect, archive, restore } from '../tools/discovery.mjs'
import { inbox } from '../tools/correlation.mjs'
import { readBinding } from '../tools/bindings.mjs'
import { compose } from '../tools/compose.mjs'
import { readFileSync } from 'node:fs'

const source = 'https://example.org/catalog'
const bytes = value => Buffer.from(JSON.stringify(value, null, 2) + '\n')
const options = (format, extra) => ({ source, format, ...extra })
const asyncSelection = options('asyncapi', { pointer: '/components/correlationIds/reply/location' })
const description = location => ({ asyncapi: '3.1.0', info: { title: 'Reports', version: '1' },
  components: { correlationIds: { reply: { location } } } })
const correlation = location => inspect(bytes(description(location)), asyncSelection)
const producer = 'https://example.org/worker'
const type = 'org.example.ready'
const message = (id, key) => ({ specversion: '1.0', type, source: producer, id, data: { key } })
const ar = options('arazzo', { pointer: '/workflows/0/outputs/value' })
const workflow = value => ({ arazzo: '1.1.0', workflows: [{ outputs: { value } }] })
const ow = options('openworkflow', { pointer: '/do/0/transform/set/key' })
const foreign = { document: { dsl: '1.0.3' }, evaluate: { language: 'jq', mode: 'strict' },
  do: [{ transform: { set: { key: '${ .items | length }' } } }] }

test('10,000 reverse-order replies with cancellations, duplicates and late deliveries', () => {
  const box = inbox(correlation('$message.payload#/key'), producer, type)
  for (let i = 0; i < 10000; i++) {
    box.expect(String(i))
    if (i % 5 === 0) box.cancel(String(i))
  }
  for (let i = 9999; i >= 0; i--) {
    const key = String(i)
    const event = message('reply-' + key, key)
    assert.deepEqual(box.receive(event), { key, kind: i % 5 ? 'accepted' : 'late' })
    assert.equal(box.receive(event).kind, 'duplicate')
    assert.equal(box.receive(message('late-' + key, key)).kind, 'late')
  }
})

test('escaped header pointers, source scoping, conflicting IDs and unknown requests', () => {
  const report = correlation('$message.header#/x~1key')
  const box = inbox(report, producer, type)
  const event = message('same', 'unused')
  box.expect('a')
  box.expect('b')
  const header = { 'x/key': 'a' }
  assert.throws(() => box.receive(event), /MISSING_VALUE/)
  assert.throws(() => box.receive(event, { 'x/key': 'unknown' }), /UNMATCHED_REPLY/)
  assert.throws(() => box.receive({ ...event, source: '/other' }, header), /UNEXPECTED_EVENT/)
  assert.equal(box.receive(event, header).kind, 'accepted')
  assert.throws(() => box.receive(event, { 'x/key': 'b' }), /CONFLICTING_EVENT/)
  assert.throws(() => box.receive(message('same','changed'), header), /CONFLICTING_EVENT/)
  assert.equal(box.receive(message('second','b'), { 'x/key': 'b' }).kind, 'accepted')
  assert.throws(() => box.expect('a'), /INVALID_REQUEST/)
  assert.throws(() => inbox(correlation('$message.payload#/bad~2key'), producer, type), /NO_MAPPING/)
})

test('translate only a named input. Never evaluate foreign expressions', () => {
  const result = inspect(bytes(workflow('$inputs.order')), ar)
  assert.equal(result.fidelity, 'mapped')
  assert.equal(readBinding(result.binding, { input: { order: false } }), false)
  assert.throws(() => readBinding(result.binding, { input: {} }), /MISSING_VALUE/)
  for (const expression of ['$inputs.a.b','$inputs.x + 1','$steps.one.outputs.x','{$inputs.name}', '$inputs.x\n']) {
    const report = inspect(bytes(workflow(expression)), ar)
    assert.equal(report.binding, null)
    assert.equal(report.fidelity, 'unsupported')
    assert.equal(report.expression, expression)
  }
  const other = inspect(bytes(foreign), ow)
  assert.equal(other.fidelity, 'adapterRequired')
  assert.equal(other.origin.dialect, 'jq')
  assert.equal(other.binding, null)
})

const vectors = [
  [options('jsonschema'), { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'string' }],
  [options('openapi', { path: '/jobs', method: 'get' }), { openapi: '3.1.1', paths: {
    '/jobs': { get: { responses: {
      200: { description: 'done', content: { 'application/json': { schema: { type: 'string' } } } },
      202: { description: 'accepted', content: { 'application/json': { schema: { type: 'object' } } } }
    } } }
  } }],
  [options('mcp', { name: 'review' }), { protocolVersion: '2025-11-25', tools: [{ name: 'review', inputSchema: { type: 'object' } }] }],
  [asyncSelection, description('$message.payload#/key')],
  [options('cloudevents'), message('event','request')],
  [ar, workflow('$inputs.order')], [ow, foreign]
]

test('discovery preserves distinct success bodies and cannot substitute for a trusted composition', () => {
  const [selection, doc] = vectors[1]
  const report = inspect(bytes(doc), selection)
  assert.deepEqual(report.alternatives.map(a => a.response.content['application/json'].schema.type),
    ['string', 'object'])
  const read = file => readFileSync(new URL('../examples/ports/' + file, import.meta.url))
  const resources = { lock: JSON.parse(read('lock.json')),
    sources: new Map([['https://schemas.example.org/payloads/1', read('payloads.json')]]) }
  const app = JSON.parse(read('orders.json'))
  assert.throws(() => compose([report], app, resources), /INVALID_PORT/)
  assert.equal(compose(JSON.parse(read('contracts.json')), app, resources).application.entry, 'orders')
  assert.throws(() => inspect(bytes({ ...vectors[0][1], $vocabulary: { 'https://example.org/custom': true } }),
    vectors[0][0]), /UNSUPPORTED_EXTENSION/)
})

for (const [selection, doc] of vectors) {
  test(selection.format + ' restores exact bytes and rejects origin and projection drift', () => {
    const input = bytes({ ...doc, 'x-note': 'preserve unicode Ω' })
    const record = JSON.parse(JSON.stringify(archive(input, selection)))
    const pinned = inspect(input, selection).origin
    assert.deepEqual(restore(record, selection, pinned), input)
    assert.throws(() => restore(record, { ...selection, source: source + '/other' }, pinned), /ORIGIN_DRIFT/)
    const changed = Buffer.concat([input, Buffer.from(' ')]).toString('base64')
    assert.throws(() => restore({ ...record, encoded: changed }, selection, pinned), /ORIGIN_DRIFT/)
    record.report.fidelity = 'changed'
    assert.throws(() => restore(record, selection, pinned), /PROJECTION_DRIFT/)
    assert.throws(() => inspect(bytes({ ...doc, extra: { 'x-sops-required': ['org.example.review'] } }), selection),
      /UNSUPPORTED_EXTENSION/)
  })
}
