import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { validator } from '../tools/offline-resources.mjs'

const https = 'https://schemas.example.org/package/root'
const uuid = 'urn:uuid:140736da-d85b-48fc-abea-6838689f6147'

test('bounded schema traversal reports depth before validator compilation', () => {
  let doc = { type: 'string' }
  for (let i = 0; i < 65; i++) doc = { allOf: [doc] }
  assert.throws(() => check(doc), /SCHEMA_DEPTH/)
})

function check(doc, id = https, bundled = false) {
  const bytes = Buffer.from(JSON.stringify(doc))
  const resource = {
    alias: 'org.example.root', id, version: '1', retrieval: https,
    dialect: 'https://json-schema.org/draft/2020-12/schema',
    integrity: 'sha256-' + createHash('sha256').update(bytes).digest('hex'),
    imports: []
  }
  return validator({ lockVersion: '1.0.0', entry: resource.alias, resources: [resource] },
    new Map([[https, bytes]]), bundled)
}

for (const bundled of [false, true]) {
  const label = bundled ? 'reloaded' : 'separate'
  for (const id of [uuid, https]) {
    for (const ref of ['#/$defs/a~1b~0c', '#code']) {
      test([label, id, ref].join(' '), () => {
        const validate = check({
          $id: id, $defs: { 'a/b~c': { $anchor: 'code', type: 'integer' } }, $ref: ref
        }, id, bundled)
        assert.equal(validate(2), true)
        assert.equal(validate('2'), false)
      })
    }
  }

  test(label + ': nearest ID wins and example data is inert', () => {
    const validate = check({
      $id: './root', examples: [{ $id: https }],
      $defs: {
        parent: {
          $id: 'sub/parent',
          $defs: { child: { $id: 'child', type: 'integer' } },
          type: 'array', items: { $ref: './child' }
        },
        other: { $id: 'child', type: 'string' }
      },
      $ref: 'sub/parent'
    }, https, bundled)
    assert.equal(validate([1]), true)
    assert.equal(validate(['1']), false)
  })
}

for (const path of ['root', '../package/root', 'https://SCHEMAS.example.org:443/package/root',
  'r%6Fot', './tmp/../root']) {
  test('nested collision ' + path, () => {
    assert.throws(() => check({ properties: { x: { $id: path } } }), /DUPLICATE_ID/)
  })
}

test('reject sibling collisions, including identical embedded schemas', () => {
  for (const doc of [
    { $defs: { a: { $id: 'x' }, b: { $id: 'x' } } },
    { allOf: [{ $anchor: 'same' }, { $anchor: 'same' }] },
    { type: 'array', prefixItems: [{ $id: uuid }, { $id: uuid.toUpperCase() }] }
  ]) assert.throws(() => check(doc), /DUPLICATE_ID/)
})

test('absolute UUID resource from HTTPS, with relative paths forbidden under a UUID', () => {
  const validate = check({ $defs: { x: { $id: uuid, type: 'boolean' } }, $ref: uuid })
  assert.equal(validate(false), true)
  assert.equal(validate(0), false)
  assert.throws(() => check({ $id: uuid, $ref: 'child' }, uuid), /INVALID_URI/)
})

test('reject malformed or out-of-profile identifiers and nested dialect changes', () => {
  for (const ref of ['#/', '#/a~2b', '#a#b']) {
    assert.throws(() => check({ $ref: ref }), /INVALID_FRAGMENT/)
  }
  assert.throws(() => check({ $ref: '#missing' }), /UNRESOLVED_REFERENCE/)
  for (const id of [null, 23, '../a#x', 'bad%gg', 'a%2fb', 'a b', 'file:///tmp/x',
    'https://user@example.org/x', '//host/path', 'urn:com.example:thing', 'x?rev=1']) {
    assert.throws(() => check({ $defs: { x: { $id: id } } }), /INVALID_URI/)
  }
  assert.throws(() => check({ $defs: { x: { $schema: 'other' } } }), /DIALECT_MISMATCH/)
})
