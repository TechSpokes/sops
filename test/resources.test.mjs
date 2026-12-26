import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { validator } from '../tools/offline-resources.mjs'

const read = file => readFileSync(new URL('../examples/resources/' + file, import.meta.url))
const lock = JSON.parse(read('lock.json'))
const sources = new Map([
  ['https://schemas.example.org/orders/order.json', read('order.json')],
  ['https://mirror.example.org/line.json', read('line.json')]
])

test('nested identity colliding with another document fails in either declaration order', () => {
  const copy = structuredClone(lock)
  const [root, line] = copy.resources
  const files = new Map(sources)
  const bytes = Buffer.from(JSON.stringify({ $defs: { other: { $id: line.id } } }))
  files.set(root.retrieval, bytes)
  root.integrity = 'sha256-' + createHash('sha256').update(bytes).digest('hex')
  for (const resources of [copy.resources, copy.resources.toReversed()]) {
    assert.throws(() => validator({ ...copy, resources }, files), { message: 'DUPLICATE_ID ' + line.id })
  }
})

test('long acyclic import chains reach the local depth limit before loading bytes', () => {
  const resources = Array.from({ length: 65 }, (_, i) => ({
    ...lock.resources[0], alias: 'org.example.r' + i,
    id: 'https://example.org/' + i, imports: i === 64 ? [] : ['org.example.r' + (i + 1)]
  }))
  assert.throws(() => validator({ ...lock, entry: resources[0].alias, resources }, sources), /IMPORT_DEPTH/)
})

for (const bundled of [false, true]) {
  const mode = bundled ? 'compound' : 'separate'
  test(mode + ': anonymous root, sibling fragment, nested ID and recursive child', () => {
    const validate = validator(lock, sources, bundled)
    for (const [value, expected] of [
      [{ items: [] }, true],
      [{ items: [{ code: 'AA', children: [{ code: 'BB' }] }] }, true],
      [{ items: [{ code: 'AA', children: [{ code: 'b' }] }] }, false],
      [{ items: [{}] }, false], [{}, false]
    ]) assert.equal(validate(value), expected, JSON.stringify(validate.errors))
  })

  test(mode + ': unresolved references do not trigger retrieval', () => {
    const copy = structuredClone(lock)
    const files = new Map(sources)
    const root = copy.resources[0]
    const bytes = Buffer.from('{"$ref":"missing.json"}')
    files.set(root.retrieval, bytes)
    root.integrity = 'sha256-' + createHash('sha256').update(bytes).digest('hex')
    assert.throws(() => validator(copy, files, bundled), /^Error: UNRESOLVED_REFERENCE /)
  })
}

for (const [code, change] of [
  ['INVALID_LOCK', a => { a.unexpected = true }],
  ['DUPLICATE_ALIAS', (a,b) => { b.alias = a.alias }],
  ['DUPLICATE_ID', (a,b) => { b.id = a.id }],
  ['IDENTITY_MISMATCH', a => { a.id += '.other' }],
  ['IMPORT_CYCLE', (a,b) => { b.imports.push(a.alias) }],
  ['MISSING_IMPORT', a => { a.imports.push('org.example.other') }],
  ['UNUSED_RESOURCE', a => { a.imports = [] }],
  ['RETRIEVAL_DENIED', a => { a.retrieval = 'https://other.example.org/source' }],
  ['MISSING_RESOURCE', (a,b,files) => files.set(b.retrieval, null)],
  ['INTEGRITY_MISMATCH', (a,b,files) => files.set(b.retrieval, Buffer.from('{}'))]
]) {
  test('lock: ' + code, () => {
    const copy = structuredClone(lock)
    const files = new Map(sources)
    change(...copy.resources, files)
    assert.throws(() => validator(copy, files), new RegExp('^Error: ' + code + ' '))
  })
}
