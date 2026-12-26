import test from 'node:test'
import assert from 'node:assert/strict'
import { inspect } from '../tools/discovery.mjs'

const source = 'https://example.org/descriptions'
const api = { source, format: 'openapi', path: '/jobs/~active', method: 'post' }
const tool = { source, format: 'mcp', name: 'review' }
const emit = value => Buffer.from(JSON.stringify(value))
const describe = responses => emit({ openapi: '3.1.1', info: { title: 'Jobs', version: '1' },
  paths: { [api.path]: { post: { responses } } } })
const inputSchema = { type: 'object' }
const list = tools => emit({ protocolVersion: '2025-11-25', tools })

test('preserve status, media alternatives, no-content success and source provenance', () => {
  const bytes = describe({
    200: { description: 'Done', content: { 'text/plain': {}, 'application/json': {} } },
    202: { description: 'Queued', headers: { Location: { schema: { type: 'string' } } } },
    204: { description: 'Empty' }, 400: { description: 'Invalid' }
  })
  const result = inspect(bytes, api)
  assert.equal(result.fidelity, 'mapped')
  assert.deepEqual(result.alternatives.map(x => x.status), ['200','202','204'])
  assert.deepEqual(result.alternatives[0].media, ['application/json','text/plain'])
  assert.equal(result.alternatives[1].response.headers.Location.schema.type, 'string')
  assert.deepEqual(result.alternatives[2].media, [])
  assert.equal(result.origin.pointer, '/paths/~1jobs~1~0active/post')
  assert.equal(result.origin.source, source)
  assert.notEqual(result.origin.integrity, inspect(Buffer.concat([bytes, Buffer.from(' ')]), api).origin.integrity)
})

test('retain unknown ranges and external dependencies without fetching', () => {
  const result = inspect(describe({ '2XX': {}, 200: { $ref: 'https://example.org/external' } }), api)
  assert.equal(result.fidelity, 'adapterRequired')
  assert.ok(result.unresolved.includes('range:2XX'))
  assert.ok(result.unresolved.includes('reference:200'))
})

test('an absent tool output contract stays unresolved', () => {
  const entry = { name: 'review', inputSchema }
  const result = inspect(list([entry]), tool)
  assert.equal(result.fidelity, 'adapterRequired')
  assert.ok(result.unresolved.includes('outputSchema'))
  assert.ok(!Object.hasOwn(result.tool, 'outputSchema'))
  assert.throws(() => inspect(list([entry,entry]), tool), /AMBIGUOUS/)
  const typed = inspect(list([{ ...entry, outputSchema: { type: 'object' } }]), tool)
  assert.equal(typed.fidelity, 'mapped')
  assert.ok(typed.unresolved.includes('effects'))
})

test('unsupported required extensions and versions block discovery', () => {
  assert.throws(() => inspect(list([]), { ...tool, required: ['org.example.policy'] }), /UNSUPPORTED_EXTENSION/)
  assert.throws(() => inspect(emit({ openapi: '3.0.0' }), api), /UNSUPPORTED_VERSION/)
})
