import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync,
  rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildExpanded, verifyExpanded } from '../tools/distribution-1.1.mjs'
import { buildDistribution, verifyDistribution } from '../tools/distribution.mjs'
import { fixtureProvider } from '../tools/provider-example.mjs'
import { admitProviders } from '../tools/provider-bindings.mjs'

const read = path => JSON.parse(readFileSync(new URL('../' + path,import.meta.url)))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

test('a provider used only in named branches is required exactly once', () => {
  const bundle = read('examples/plans/advanced.json')
  bundle.plan.nodes = bundle.plan.nodes.filter(n => n.parallel)
  const host = fixtureProvider(read('examples/plans/catalog.json'))
  host.authorize = () => true
  const doc = host.bind(bundle)
  assert.deepEqual([...admitProviders(bundle,doc,host).keys()],['reviewer'])
  doc.bindings = []
  assert.throws(() => admitProviders(bundle,doc,host), /MISSING_SLOT/)
})

test('reproducible, relocatable S10 with independent trust and no ambient access', async t => {
  const base = mkdtempSync(join(tmpdir(),'sops expanded '))
  t.after(() => rmSync(base,{ recursive:true, force:true }))
  const fresh = join(base,'first')
  const second = join(base,'second')
  const trusted = await buildExpanded(fresh)
  const lock = read('conformance/expanded.lock.json')
  assert.equal(trusted,lock.manifestSha256)
  assert.equal(await buildExpanded(second),trusted)
  await assert.rejects(buildExpanded(fresh),/EEXIST/)
  const dir = join(base,'relocated')
  renameSync(fresh,dir)
  const verify = () => verifyExpanded(dir,trusted)
  const manifest = join(dir,'manifest.json')
  const bytes = readFileSync(manifest)
  assert.equal(sha(bytes),trusted)
  assert.deepEqual(readFileSync(join(second,'manifest.json')),bytes)
  const { format,sha256 } = JSON.parse(bytes)
  assert.equal(format,'1.1.0')
  assert.equal(format,lock.format)
  assert.equal(verify(),lock.members)
  assert.equal(verify(),Object.keys(sha256).length)
  assert.equal(verifyExpanded(second,trusted),verify())
  assert.throws(() => verifyExpanded(dir,'0'.repeat(64)),/MANIFEST_DRIFT/)
  assert.throws(() => verifyExpanded(dir),/MANIFEST_DRIFT/)
  const legacy = join(base,'legacy')
  const old = buildDistribution(legacy)
  assert.equal(old,'8ec4b5a7ed87fb24b6e6bc82bb16aa3eb877eb3cbfef59bf854fe55a1840652a')
  assert.equal(verifyDistribution(legacy,old),28)
  assert.throws(() => verifyExpanded(legacy,old),/INVALID_DISTRIBUTION/)
  assert.throws(() => verifyDistribution(dir,trusted),/UNEXPECTED_ENTRY/)

  const run = (cwd,tool) => execFileSync(process.execPath,
    ['--permission','--allow-fs-read=.',tool],{ cwd,env:{},encoding:'utf8' })
  assert.match(run(dir,'tools/consume.mjs'),/Replay passed/)
  const result = run(dir,'tools/consume-expanded.mjs')
  assert.equal(result,run(second,'tools/consume-expanded.mjs'))
  const report = JSON.parse(result)
  assert.deepEqual(report.mismatches,[])
  assert.equal(report.format,format)
  assert.equal(new Set(report.passed).size,120)
  for (const id of Object.keys(read('conformance/expanded.json').rejections))
    assert.ok(report.passed.includes(id),id)

  // Simulate content drift even when a replacement manifest agrees with it.
  for (const name of ['packages/advanced/bindings.json','packages/alternate/config.json',
    'examples/history.json','conformance/deployed.json','schemas/workflow/1.1.0.schema.json',
    'engines/advanced.json','tools/consume-expanded.mjs','node_modules/ajv/dist/2020.js']) {
    const file = join(dir,name)
    const original = readFileSync(file)
    unlinkSync(file)
    assert.throws(verify,/MISSING_ENTRY/)
    writeFileSync(file,original)
    appendFileSync(file,' ')
    assert.throws(verify,/RESOURCE_DRIFT/)
    const replacement = JSON.parse(bytes)
    replacement.sha256[name] = sha(readFileSync(file))
    writeFileSync(manifest,JSON.stringify(replacement))
    assert.throws(verify,/MANIFEST_DRIFT/)
    writeFileSync(manifest,bytes)
    writeFileSync(file,original)
  }
  const extra = join(dir,'packages','advanced','extra')
  writeFileSync(extra,'')
  assert.throws(verify,/UNEXPECTED_ENTRY/)
  unlinkSync(extra)
  mkdirSync(extra)
  assert.throws(verify,/UNEXPECTED_ENTRY/)
  appendFileSync(manifest,' ')
  assert.throws(verify,/MANIFEST_DRIFT/)
  writeFileSync(manifest,bytes)
  rmSync(extra,{ recursive:true })
  linkSync(manifest,extra)
  assert.throws(verify,/UNSAFE_ENTRY/)
  unlinkSync(extra)
  symlinkSync(second,extra,process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(verify,/UNSAFE_ENTRY/)
  assert.throws(() => verifyExpanded(extra,trusted),/INVALID_DIRECTORY/)
  assert.throws(() => verifyExpanded(extra + '/',trusted),/INVALID_DIRECTORY/)
  unlinkSync(extra)
  assert.equal(verify(),Object.keys(sha256).length)
  unlinkSync(manifest)
  assert.throws(verify,/MISSING_ENTRY manifest.json/)
})
