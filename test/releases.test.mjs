import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { released } from '../tools/distribution.mjs'

const text = url => readFileSync(url, 'utf8').replaceAll('\r\n','\n')
const root = new URL('../', import.meta.url)

// Tools and pages evolve. Published formats, examples and vectors do not.
test('released schemas, examples and vectors match the live tree', () => {
  const names = readdirSync(released, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => (entry.parentPath + '/' + entry.name).replaceAll('\\','/').split('/releases/1.1.0/')[1])
    .filter(name => /^(schemas|examples|conformance)\//.test(name))
  assert.ok(names.length > 30)
  for (const name of names) assert.equal(text(new URL(name, root)), text(new URL(name, released)), name)
})
