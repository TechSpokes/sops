import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { check, LEVELS, passes } from '../tools/v2/check.mjs'
import { summary } from '../tools/v2/describe.mjs'
import { indexSystem, readSystem } from '../tools/v2/read.mjs'

const path = relative => fileURLToPath(new URL(`../${relative}`, import.meta.url))
const json = relative => JSON.parse(readFileSync(path(relative), 'utf8'))
const found = file => check(readSystem(path(file))).map(({ code, level, at }) => ({ code, level, at }))

const expected = json('conformance/v2/expected.json')
const cases = readdirSync(path('conformance/v2/cases')).filter(file => file.endsWith('.yaml') && file !== 'schemas.yaml').map(file => file.replace(/\.yaml$/, '')).sort()
const examples = ['coffee-shop', 'refund', 'onboarding', 'sync', 'repair']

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

test('`components` holds `schemas` and nothing else', () => {
  const system = readSystem(path('conformance/v2/cases/valid.yaml'))
  system.root.components = { schemas: {} }
  assert.deepEqual(check(system), [])
  system.root.components.responses = {}
  assert.deepEqual(check(system).map(({ code, at }) => `${code} ${at}`), ['MALFORMED /components'])
})

for (const name of examples) {
  test(`example ${name} has no finding and says what is expected`, () => {
    const system = readSystem(path(`examples/v2/${name}/sops.yaml`))
    const { findings, ...rest } = json(`examples/v2/${name}/expected.json`)
    assert.deepEqual(check(system).map(({ code, level, at }) => ({ code, level, at })), findings)
    assert.deepEqual(summary(system), rest)
  })
}

test('the same document gives the same findings', () => {
  const file = path('conformance/v2/cases/unnamed-place.yaml')
  assert.deepEqual(check(readSystem(file)), check(readSystem(file)))
})

// ----------------------------------------------------- where a finding is

// The office of the valid case, changed in memory. The schemas stay those of the cases.
const office = change => {
  const system = readSystem(path('conformance/v2/cases/valid.yaml'))
  change(system.root)
  return check(indexSystem(system.root, system.file)).map(({ code, at }) => `${code} ${at}`)
}
const clerk = root => root.units[0]
const answer = root => clerk(root).procedures[0].steps

test('a finding is at the thing that carries it: a wire, an interaction, a step or an operation', () => {
  // A wire and an interaction are written with their id when they have one.
  assert.deepEqual(office(root => { delete root.wiring[0].definition }), ['NO_DEFINITION org.example.office wires org.example.answer-letter'])
  assert.deepEqual(office(root => { delete root.wiring[0].definition; root.wiring[0].id = 'org.example.office.letters-to-clerk' }), ['NO_DEFINITION org.example.office.letters-to-clerk'])
  assert.deepEqual(office(root => { delete clerk(root).depends[0].definition; clerk(root).depends[0].id = 'org.example.office.clerk.filing' }), ['NO_DEFINITION org.example.office.clerk.filing'])
  // An operation is written as the address of its step, then `.operation`.
  assert.deepEqual(office(root => { delete answer(root).start.operation.definition }), ['NO_DEFINITION org.example.answer-letter.start.operation'])
  assert.deepEqual(office(root => { answer(root).start.operation.retrieves = { stamp: { $ref: 'schemas.yaml#/components/schemas/Nothing' } } }), ['UNKNOWN_SCHEMA org.example.answer-letter.start.operation'])
  // A reference is reported at the thing that holds it.
  assert.deepEqual(office(root => { clerk(root).schema = { $ref: 'schemas.yaml#/components/schemas/Nothing' } }), ['UNKNOWN_SCHEMA org.example.office.clerk'])
  assert.deepEqual(office(root => { answer(root).start.passes = { $ref: 'schemas.yaml#/components/schemas/Nothing' } }), ['UNKNOWN_SCHEMA org.example.answer-letter.start'])
})

test('a schema is asked for where data crosses, on the step or on its operation', () => {
  // `receives` on the operation stands for `passes` on the step, and `returns` for `expects`.
  assert.deepEqual(office(root => {
    const { start } = answer(root)
    start.operation.receives = start.passes
    start.operation.returns = start.expects
    delete start.passes
    delete start.expects
  }), [])
  assert.deepEqual(office(root => { delete answer(root).start.passes }), ['NO_SCHEMA org.example.answer-letter.start'])
  // A step that reads nothing passes nothing: no schema is asked for.
  assert.deepEqual(office(root => { delete answer(root).start.reads; delete answer(root).start.passes }), [])
})

test('what is wrong with a wire is reported once, at the wire', () => {
  for (const name of ['wire-not-provided', 'wire-outside', 'wire-to-itself', 'wire-twice']) {
    assert.deepEqual([...new Set(expected[name].map(finding => finding.at))], ['org.example.office wires org.example.file-letter'], name)
    assert.ok(expected[name].every(finding => finding.code.startsWith('WIRE_')), name)
  }
})

test('each thing that is wrong has its finding, and an id or a name counts when it is written', () => {
  const codes = name => expected[name].map(finding => finding.code)
  assert.deepEqual(codes('unknown-step'), ['UNKNOWN_STEP', 'UNKNOWN_STEP'])
  assert.deepEqual(codes('misplaced-key-triggers'), ['MISPLACED_KEY', 'MISPLACED_KEY'])
  assert.deepEqual(codes('unnamed-place'), ['UNNAMED_PLACE', 'UNNAMED_PLACE'])
  // A procedure written twice and two wires for one procedure are not also a duplicate id or name.
  assert.deepEqual(codes('procedure-twice'), ['PROCEDURE_TWICE'])
  assert.deepEqual(codes('wire-twice'), ['WIRE_TWICE'])
})

test('the unit and the relation of an interaction are its position, and are not written', () => {
  for (const key of ['relation', 'unit']) {
    const findings = office(root => { clerk(root).provides[0][key] = key === 'unit' ? 'org.example.office.clerk' : 'provides' })
    assert.deepEqual(findings, ['MALFORMED /units/0/provides/0'])
  }
})

test('a system whose units are in their own files says the same as the system in one file', () => {
  const whole = readSystem(path('conformance/v2/cases/valid.yaml'))
  const files = readSystem(path('conformance/v2/cases/valid-files.yaml'))
  assert.deepEqual(summary(files), summary(whole))
  assert.deepEqual([...files.units.keys()], [...whole.units.keys()])
})

test('a unit in its own file is a document, and is checked alone', () => {
  // Alone, the clerk is a root: what it depends on must be given from outside.
  assert.deepEqual(found('conformance/v2/cases/files/archive.yaml'), [])
  assert.ok(found('conformance/v2/cases/files/clerk.yaml').some(({ code, at }) => code === 'ROOT_DEPENDS' && at === 'org.example.office.clerk depends org.example.file-letter'))
})

test('a finding in a unit of another file is the finding of the same unit written in place', () => {
  const files = change => {
    const system = readSystem(path('conformance/v2/cases/valid-files.yaml'))
    change(system.root)
    return check(indexSystem(system.root, system.file)).map(({ code, at }) => `${code} ${at}`)
  }
  for (const change of [
    root => { answer(root).start.redirects = ['nowhere'] },
    root => { answer(root).start.passes = { $ref: 'schemas.yaml#/components/schemas/Nothing' } },
    root => { clerk(root).colour = 'blue' }
  ]) assert.deepEqual(files(change), office(change))
})

test('a reference to a unit names a file, without a fragment', () => {
  assert.deepEqual(office(root => { root.units.push({ $ref: 'files/clerk.yaml#/units/0' }) }), ['MALFORMED /units/2/$ref'])
})

test('`format` in a schema is enforced', async () => {
  const { createSchemas } = await import('../tools/v2/schemas.mjs')
  const values = {
    date: [['2030-02-28', '2028-02-29'], ['2030-02-31', '2030-2-1', 'tomorrow']],
    time: [['09:30:00Z', '09:30:00.5+02:00'], ['09:30', '25:00:00Z']],
    'date-time': [['2030-01-01T09:30:00Z'], ['2030-01-01', '2030-02-31T09:30:00Z', '2030-01-01T09:30:00']],
    duration: [['P14D', 'PT1M', 'P1W', 'P1Y2M3DT4H'], ['P', 'PT', 'P1DT', '14 days']],
    email: [['ada@example.org'], ['ada', 'ada @example.org']],
    uri: [['https://example.org/a?b=c#d', 'mailto:ada@example.org'], ['example.org', '/a/b', 'https://example.org/a b']],
    uuid: [['7f3a9c12-0000-4000-8000-000000000000'], ['7f3a9c12']]
  }
  for (const [format, [good, bad]] of Object.entries(values)) {
    const schemas = createSchemas({ '/s.yaml': { Value: { type: 'string', format } } })
    const problems = value => schemas.problems({ $ref: '#/Value' }, '/s.yaml', value)
    for (const value of good) assert.deepEqual(problems(value), [], `${format} ${value}`)
    for (const value of bad) assert.equal(problems(value).length, 1, `${format} ${value}`)
  }
})
