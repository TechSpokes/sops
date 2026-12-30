// A document is taken apart into one file for each unit, and put together
// again. Nothing it says may change on the way.
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse, stringify } from 'yaml'
import * as refund from '../examples/v2/refund/implementations.mjs'
import { check, passes } from '../tools/v2/check.mjs'
import { summary } from '../tools/v2/describe.mjs'
import { combine, split } from '../tools/v2/files.mjs'
import { readSystem, stepsOf } from '../tools/v2/read.mjs'
import { createEngine } from '../tools/v2/run.mjs'

const path = relative => fileURLToPath(new URL(`../${relative}`, import.meta.url))
const example = name => path(`examples/v2/${name}/sops.yaml`)
const cases = path('conformance/v2/cases')
const documents = [
  ...readdirSync(path('examples/v2')).map(example),
  ...readdirSync(cases).filter(name => name.startsWith('valid')).map(name => join(cases, name))
]

// A folder with these files, for the time of one test.
const folder = (t, files) => {
  const place = mkdtempSync(join(tmpdir(), 'sops-'))
  t.after(() => rmSync(place, { recursive: true }))
  const write = (name, text) => { writeFileSync(join(place, name), text); return join(place, name) }
  for (const [name, text] of files) write(name, text)
  return { place, write, file: name => join(place, name), change: (name, change) => {
    const document = parse(readFileSync(join(place, name), 'utf8'))
    change(document)
    write(name, stringify(document))
  } }
}
const codes = file => check(readSystem(file)).map(({ code, at }) => `${code} ${at}`)
const read = file => { const system = readSystem(file); return { summary: summary(system), codes: codes(file) } }

test('a document says the same in one file, in several, and in one file again', t => {
  assert.ok(documents.length > 5)
  for (const document of documents) {
    const said = read(document)
    const parts = folder(t, split(document).files)
    assert.deepEqual(read(parts.file('sops.yaml')), said, document)
    const { text } = combine(parts.file('sops.yaml'))
    assert.deepEqual(read(parts.write('whole.yaml', text)), said, document)
    // The file needs nothing beside it, and is a document for `split` again.
    assert.deepEqual(readSystem(parts.file('whole.yaml')).units.size, readSystem(document).units.size)
    assert.ok(!/\$ref: ['"]?[^#'" ]*\.ya?ml/.test(text), document)
    const again = folder(t, split(parts.file('whole.yaml')).files)
    assert.equal(combine(again.file('sops.yaml')).text, text)
  }
})

test('each unit has a file that is checked alone. What is left to say is what it asks from others', t => {
  for (const document of documents) {
    const units = readSystem(document).units.size
    const parts = folder(t, split(document).files)
    const names = readdirSync(parts.place).filter(name => name !== 'schemas.yaml')
    assert.equal(names.length, units, document)
    for (const name of names) {
      const findings = check(readSystem(parts.file(name)))
      assert.ok(passes(findings), `${document} ${name}`)
    }
  }
  const desk = folder(t, split(example('refund')).files).file('desk.yaml')
  assert.deepEqual(codes(desk), ['find-order', 'propose-decision', 'approve-refund', 'pay-refund', 'find-refund'].map(name => `ROOT_DEPENDS org.example.support.desk depends org.example.${name}`))
})

test('a step says what it passes to another unit and needs back from it', t => {
  const steps = (document, unit) => new Map(stepsOf(readSystem(folder(t, split(example(document)).files).file(unit))).map(({ address, step }) => [address, step]))
  const pay = steps('refund', 'desk.yaml').get('org.example.handle-refund.pay')
  assert.deepEqual([pay.passes, pay.expects], ['PayRefundParameters', 'PayRefundData'].map(name => ({ $ref: `schemas.yaml#/components/schemas/${name}` })))
  // Nothing comes back from what is triggered.
  const tell = steps('refund', 'desk.yaml').get('org.example.handle-refund.tell')
  assert.ok(tell.passes && !tell.expects)
  // Three procedures are asked at once. What they give comes back together.
  const files = split(example('onboarding')).files
  const { start } = parse(files.get('people.yaml')).procedures[0].steps
  const name = start.expects.$ref.split('/').at(-1)
  assert.deepEqual(parse(files.get('schemas.yaml')).components.schemas[name], {
    allOf: ['CreateAccountData', 'PrepareLaptopData', 'EnrollInPayrollData'].map(one => ({ $ref: `#/components/schemas/${one}` }))
  })
})

test('a unit that was changed alone is found out when the system is put together', t => {
  const parts = folder(t, split(example('refund')).files)
  // Payments now asks for a currency, and says so in its own file only.
  parts.change('payments.yaml', payments => {
    const context = { allOf: [{ $ref: 'schemas.yaml#/components/schemas/PayRefundContext' }, { properties: { parameters: { required: ['currency'], properties: { currency: { type: 'string' } } } } }] }
    payments.components = { schemas: { PayRefundContext: context } }
    payments.procedures[0].context.schema.$ref = '#/components/schemas/PayRefundContext'
  })
  assert.ok(passes(check(readSystem(parts.file('payments.yaml')))))
  const expected = ['NOT_PASSED org.example.handle-refund.pay', 'NOT_PASSED org.example.handle-refund.again']
  assert.deepEqual(codes(parts.file('sops.yaml')), expected)
  // Two schemas have the same name. Both are kept, and the tool says which one is renamed.
  const { text, renamed } = combine(parts.file('sops.yaml'))
  assert.deepEqual(renamed.map(({ name, to }) => [name, to]), [['PayRefundContext', 'PayRefundContext-2']])
  assert.deepEqual(codes(parts.write('whole.yaml', text)), expected)
})

test('what was put together runs', async t => {
  const parts = folder(t, split(example('refund')).files)
  const file = parts.write('whole.json', combine(parts.file('sops.yaml'), true).text)
  JSON.parse(readFileSync(file, 'utf8'))
  const world = refund.createWorld()
  const engine = createEngine(readSystem(file), { implementations: refund.implementations(world), kept: refund.given() })
  const request = { customer: 'ada@example.org', order: 'A-1', reason: 'It arrived broken.' }
  const { data } = await engine.start('org.example.handle-refund', { authority: 'customer', parameters: { request } })
  assert.equal(data.payment.refund, 'refund-A-1-1')
})

test('comments, anchors and schemas that nothing refers to are kept', t => {
  const { file } = folder(t, [['office.yaml', `# An office.
sops: 2.0.0
id: office
name: Office
definition: Answers letters.
units:
  - id: office.clerk
    name: Clerk
    definition: &what Writes.
  - { id: office.Clerk, name: Second clerk, definition: *what }
  - { id: office.schemas, name: Schemas, definition: Has the name of a file. }
components:
  schemas:
    Unused: { type: string } # Not yet.
`], ['plain.yaml', `# An office.
sops: 2.0.0
id: office
name: Office
definition: Answers letters.
units:
  # In the order in which they were hired.
  - { id: office.clerk, name: Clerk, definition: Writes. }
  # The one who keeps the letters.
  - { id: office.archive, name: Archive, definition: Keeps. }
components: { schemas: { Unused: { type: string } } }
`]])
  const { files } = split(file('office.yaml'))
  assert.deepEqual([...files.keys()], ['sops.yaml', 'schemas.yaml', 'clerk.yaml', 'Clerk-2.yaml', 'schemas-2.yaml'])
  assert.equal(parse(files.get('Clerk-2.yaml')).definition, 'Writes.')
  const plain = split(file('plain.yaml')).files
  assert.match(plain.get('sops.yaml'), /^# An office\.\n/)
  assert.match(plain.get('sops.yaml'), /# In the order in which they were hired\.\n/)
  assert.match(plain.get('archive.yaml'), /^# The one who keeps the letters\.\n/)
  assert.deepEqual(parse(plain.get('schemas.yaml')).components.schemas, { Unused: { type: 'string' } })
})

test('a file that is not there is an error with a code', t => {
  const { file } = folder(t, [['office.yaml', 'sops: 2.0.0\nid: office\nname: Office\ndefinition: Answers.\nunits: [{ $ref: gone.yaml }]\n']])
  assert.throws(() => split(file('office.yaml')), /^Error: UNKNOWN_UNIT office/)
  assert.throws(() => combine(file('office.yaml')), /^Error: UNKNOWN_UNIT office/)
})
