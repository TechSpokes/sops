import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdtempSync, rmSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildDistribution, verifyDistribution } from '../tools/distribution.mjs'

test('two clean builds agree and a trusted manifest detects byte changes', t => {
  const base = mkdtempSync(join(tmpdir(),'sops-dist-'))
  t.after(() => rmSync(base,{recursive:true}))
  const dir = join(base,'first')
  const hash = buildDistribution(dir)
  assert.equal(buildDistribution(join(base,'second')),hash)
  assert.equal(verifyDistribution(dir,hash),28)
  const result = execFileSync(process.execPath,['--permission','--allow-fs-read=.', 'tools/consume.mjs'],
    {cwd:dir,env:{},encoding:'utf8'})
  assert.match(result,/Replay passed/)
  const manifest = JSON.parse(readFileSync(join(dir,'manifest.json')))
  for (const path of Object.keys(manifest.sha256)) {
    const file = join(dir,path)
    const original = readFileSync(file)
    appendFileSync(file,' ')
    assert.throws(() => verifyDistribution(dir,hash), /RESOURCE_DRIFT/)
    writeFileSync(file,original)
  }
  writeFileSync(join(dir,'extra'),'')
  assert.throws(() => verifyDistribution(dir,hash), /UNEXPECTED_ENTRY/)
  unlinkSync(join(dir,'extra'))
  unlinkSync(join(dir,'LICENSE'))
  assert.throws(() => verifyDistribution(dir,hash), /MISSING_ENTRY/)
  writeFileSync(join(dir,'LICENSE'),readFileSync(join(base,'second','LICENSE')))
  assert.throws(() => buildDistribution(dir), /EEXIST/)
  appendFileSync(join(dir,'examples/plans/coffee-shop.json'),' ')
  assert.throws(() => verifyDistribution(dir,hash), /RESOURCE_DRIFT/)
  appendFileSync(join(dir,'manifest.json'),' ')
  assert.throws(() => verifyDistribution(dir,hash), /MANIFEST_DRIFT/)
})
