import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { check, LEVELS, passes } from '../tools/v2/check.mjs'
import { summary } from '../tools/v2/describe.mjs'
import { readSystem } from '../tools/v2/read.mjs'

const path = relative => fileURLToPath(new URL(`../${relative}`, import.meta.url))
const json = relative => JSON.parse(readFileSync(path(relative), 'utf8'))
const found = file => check(readSystem(path(file))).map(({ code, level, at }) => ({ code, level, at }))

const expected = json('conformance/v2/expected.json')
const cases = readdirSync(path('conformance/v2/cases')).filter(file => file !== 'schemas.yaml').map(file => file.replace(/\.yaml$/, '')).sort()
const examples = ['coffee-shop', 'refund', 'onboarding', 'sync']

test('every case has its expected findings, and nothing else is expected', () => {
  assert.deepEqual(Object.keys(expected).sort(), cases)
})

for (const name of cases) {
  test(`case ${name}`, () => {
    assert.deepEqual(found(`conformance/v2/cases/${name}.yaml`), expected[name])
  })
}

test('every finding has a case', () => {
  const covered = new Set(Object.values(expected).flat().map(finding => finding.code))
  assert.deepEqual(Object.keys(LEVELS).filter(code => !covered.has(code)), [])
})

test('a finding has a stable code, a level, a place and a sentence', () => {
  const [finding] = check(readSystem(path('conformance/v2/cases/cross-boundary-missing-wire.yaml')))
  assert.deepEqual(Object.keys(finding), ['code', 'level', 'at', 'detail', 'suggest'])
  assert.match(finding.detail, /^Clerk asks for org\.example\.file-letter\./)
  assert.deepEqual(finding.suggest, { wiring: { procedure: 'org.example.file-letter', unit: 'org.example.office.archive' } })
})

test('a document passes with reports and fails with an error or an invalid finding', () => {
  assert.equal(passes(check(readSystem(path('conformance/v2/cases/root-depends.yaml')))), true)
  assert.equal(passes(check(readSystem(path('conformance/v2/cases/unknown-schema.yaml')))), false)
  assert.equal(passes(check(readSystem(path('conformance/v2/cases/missing-step.yaml')))), false)
})

test('a malformed document gets only the findings about its form', () => {
  const system = readSystem(path('conformance/v2/cases/valid.yaml'))
  delete system.root.units[1].procedures[0].steps.error // MISSING_STEP, were the form right
  system.root.owner = 'someone'
  assert.deepEqual(check(system).map(finding => finding.code), ['MALFORMED'])
})

for (const name of examples) {
  test(`example ${name} has no finding and says what is expected`, () => {
    const system = readSystem(path(`examples/v2/${name}/sops.yaml`))
    const { findings, ...rest } = json(`examples/v2/${name}/expected.json`)
    assert.deepEqual(check(system), findings)
    assert.deepEqual(summary(system), rest)
  })
}

test('the same document gives the same findings', () => {
  const file = path('conformance/v2/cases/unnamed-place.yaml')
  assert.deepEqual(check(readSystem(file)), check(readSystem(file)))
})
