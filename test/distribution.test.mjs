import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildDistribution, verifyDistribution } from '../tools/distribution.mjs'

test('two clean builds agree and a trusted manifest detects byte changes', t => {
  const base = mkdtempSync(join(tmpdir(),'sops-dist-'))
  t.after(() => rmSync(base,{recursive:true}))
  const dir = join(base,'first')
  const hash = buildDistribution(dir)
  assert.equal(buildDistribution(join(base,'second')),hash)
  assert.equal(verifyDistribution(dir,hash),21)
  assert.throws(() => buildDistribution(dir), /EEXIST/)
  appendFileSync(join(dir,'examples/plans/coffee-shop.json'),' ')
  assert.throws(() => verifyDistribution(dir,hash), /RESOURCE_DRIFT/)
  appendFileSync(join(dir,'manifest.json'),' ')
  assert.throws(() => verifyDistribution(dir,hash), /MANIFEST_DRIFT/)
})
