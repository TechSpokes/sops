// Version 2.0.0 is final. Its schemas, cases, runs and examples stay byte for
// byte: v2-final.json holds the SHA-256 digest of each. When this test fails,
// restore the file. A change of the format is a new version with new files.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const files = folder => readdirSync(root + folder, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => `${entry.parentPath}/${entry.name}`.replaceAll('\\', '/').slice(root.length))

// The page about the cases, the pictures and the stand-ins may still be improved.
const final = [
  ...['unit', 'context', 'log'].map(name => `schemas/${name}/2.0.0.schema.json`),
  ...[...files('conformance/v2'), ...files('examples/v2')].filter(name => /\.(yaml|json)$/.test(name))
].sort()

test('the schemas, cases, runs and examples of version 2.0.0 are as they were when it became final', () => {
  const digests = Object.fromEntries(final.map(name => [name, createHash('sha256').update(readFileSync(root + name, 'utf8').replaceAll('\r\n', '\n')).digest('hex')]))
  assert.deepEqual(digests, JSON.parse(readFileSync(new URL('v2-final.json', import.meta.url), 'utf8')))
})
