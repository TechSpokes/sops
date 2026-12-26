import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, linkSync, symlinkSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { deploymentRevision, readPackage, preparePackage } from '../tools/package.mjs'
import { packageExample } from '../tools/package-example.mjs'

const pins = {
  'coffee-shop': 'sha256-632d39dce3cbcc2ad775b3a4b17a1b55e89140e842cfc7b0b943b85911d02cf0',
  'repeated-review': 'sha256-899a58a67b07f3c2ee83eefb9c7505af36d54f0cf2c5ad85ac5c7f2041b6a70d'
}
function stage(t, pkg) {
  const root = mkdtempSync(join(tmpdir(), 'sops package '))
  t.after(() => rmSync(root, { recursive:true, force:true }))
  writeFileSync(join(root, 'package.json'), JSON.stringify(pkg.manifest))
  for (const [name, data] of pkg.files) writeFileSync(join(root, name), data)
  return root
}

for (const [name, pin] of Object.entries(pins)) {
  test(name + ' rebuilds offline after relocation and rejects drift', t => {
    const pkg = packageExample(name)
    for (const root of [stage(t, pkg), stage(t, pkg)]) {
      const loaded = readPackage(root)
      const result = preparePackage(loaded, pin, pkg.engine)
      assert.equal(result.bundle.revision, pkg.manifest.planRevision)
      assert.equal(result.deployment, pin)
      assert.deepEqual(result.profiles, name === 'coffee-shop' ? ['core'] : ['collections','core'])
      assert.throws(() => preparePackage(loaded, 'wrong', pkg.engine), /UNTRUSTED/)
      for (const [path, data] of pkg.files) {
        const file = join(root, path)
        unlinkSync(file)
        assert.throws(() => preparePackage(readPackage(root), pin, pkg.engine), /RESOURCE_DRIFT/)
        writeFileSync(file, 'changed')
        assert.throws(() => preparePackage(readPackage(root), pin, pkg.engine), /RESOURCE_DRIFT/)
        writeFileSync(file, data)
      }
      writeFileSync(join(root, 'unexpected'), '')
      assert.throws(() => preparePackage(readPackage(root), pin, pkg.engine), /UNDECLARED/)
    }
  })
}

test('directories, links and ambiguous documents fail closed', t => {
  const pkg = packageExample('coffee-shop')
  const root = stage(t, pkg)
  const alias = join(root, 'alias')
  linkSync(join(root, 'workflow.json'), alias)
  assert.throws(() => readPackage(root), /UNSAFE_ENTRY/)
  unlinkSync(alias)
  symlinkSync(root, alias, process.platform === 'win32' ? 'junction' : 'dir')
  try { assert.throws(() => readPackage(root), /UNSAFE_ENTRY/) }
  finally { unlinkSync(alias) }
  writeFileSync(join(root, 'package.json'), '{"files":[],"files":[]}')
  assert.throws(() => readPackage(root), /AMBIGUOUS_JSON/)
})

test('rehashing cannot excuse an incorrect plan, profile or dependency', () => {
  for (const [path, text, code] of [
    ['bindings.json','{"x":0,"x":1}', /AMBIGUOUS_JSON/],
    ['requirements.json','{}', /INVALID_MANIFEST/],
    ['catalog.json','[]', /CATALOG_DRIFT/],
    ['payload.json','{}', /PAYLOAD_MISMATCH/]
  ]) {
    const pkg = packageExample('coffee-shop')
    const entry = pkg.manifest.files.find(e => e.path === path)
    pkg.files.set(path, Buffer.from(text))
    entry.integrity = 'sha256-' + createHash('sha256').update(text).digest('hex')
    const pin = deploymentRevision(pkg.manifest, pkg.files, pkg.manifest.planRevision)
    assert.throws(() => preparePackage(pkg, pin, pkg.engine), code)
  }
  const pkg = packageExample('repeated-review')
  pkg.manifest.planRevision = pins['coffee-shop']
  const pin = deploymentRevision(pkg.manifest, pkg.files, pkg.manifest.planRevision)
  assert.throws(() => preparePackage(pkg, pin, pkg.engine), /PLAN_MISMATCH/)
  const fresh = packageExample('repeated-review')
  delete fresh.engine.profiles.collections
  assert.throws(() => preparePackage(fresh, fresh.deployment, fresh.engine), /PROFILE_MISMATCH/)
})
