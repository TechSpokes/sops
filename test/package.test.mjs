import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { deploymentRevision } from '../tools/package.mjs'

const pin = bytes => 'sha256-' + createHash('sha256').update(bytes).digest('hex')
const revision = pin('plan')
function fixture() {
  const files = new Map()
  const entries = ['workflow','catalog','dependencies','payload','requirements','bindings','asset'].map(role => {
    const path = 'resources/' + role + '.json'
    const bytes = Buffer.from(JSON.stringify({ role }))
    files.set(path, bytes)
    return { role, path, integrity: pin(bytes) }
  })
  const manifest = { schemaVersion: '1.0.0', planRevision: revision, files: entries }
  return { files, entries, run: () => deploymentRevision(manifest, files, revision), manifest }
}

test('order is irrelevant and every pinned resource contributes to deployment identity', () => {
  for (let i = 0; i < 7; i++) {
    const { run, files, entries } = fixture()
    const original = run()
    entries.reverse()
    assert.equal(run(), original)
    const entry = entries[i]
    files.set(entry.path, Buffer.from('changed'))
    assert.throws(run, /RESOURCE_DRIFT/)
    entry.integrity = pin('changed')
    assert.notEqual(run(), original)
  }
})

test('closed paths, roles, inventory and plan revision', () => {
  for (const path of ['package.json','../item','a\\b','/file','a//file','a/%2e','A','aux.txt','a/con','d:/x']) {
    const { entries, run } = fixture()
    entries[0].path = path
    assert.throws(run, /INVALID_/)
  }
  const { run, entries, files, manifest } = fixture()
  entries.push(entries[0])
  assert.throws(run, /INVALID_PATH/)
  entries.pop()
  files.set('other', Buffer.alloc(0))
  assert.throws(run, /UNDECLARED/)
  files.delete('other')
  entries[0].role = 'catalog'
  assert.throws(run, /DUPLICATE_ROLE/)
  manifest.planRevision = pin('other')
  assert.throws(run, /PLAN_MISMATCH/)
})
