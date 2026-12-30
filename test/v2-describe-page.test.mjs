// The page docs/v2/describe.md says what the tools print for the bicycle
// repair. These tests run them.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import * as repair from '../examples/v2/repair/implementations.mjs'
import { check } from '../tools/v2/check.mjs'
import { readSystem } from '../tools/v2/read.mjs'
import { createEngine } from '../tools/v2/run.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const page = readFileSync(`${root}/docs/v2/describe.md`, 'utf8').replaceAll('\r\n', '\n')
const blocks = language => [...page.matchAll(new RegExp(`\`\`\`${language}\n([^]*?)\`\`\``, 'g'))].map(match => match[1])
const print = (tool, file) => {
  try { return execFileSync(process.execPath, [`tools/v2/${tool}.mjs`, file], { cwd: root, encoding: 'utf8' }) } catch (failure) { return failure.stdout }
}
const draft = 'examples/v2/repair/first-draft.yaml'
const finished = 'examples/v2/repair/sops.yaml'

test('the page shows what the tools print', () => {
  const [findings, decision, last] = blocks('text')
  const printed = print('check', draft)
  for (const finding of findings.trimEnd().split(/\n(?=\S)/)) assert.ok(printed.includes(finding), finding)
  assert.ok(print('describe', draft).includes(decision))
  assert.equal(print('check', finished), last)
  const levels = check(readSystem(`${root}/${draft}`)).map(finding => finding.level)
  assert.deepEqual([levels.filter(level => level === 'error').length, levels.filter(level => level === 'report').length], [5, 7])
  assert.match(page, /It reports 5 errors and 7 things to look at\./)
})

test('the pieces of a document in the page are those of the two files', () => {
  const [sort, retrieves, ask] = blocks('yaml').map(block => parse(block))
  const steps = file => readSystem(`${root}/${file}`).procedures.get('org.example.repair-bicycle').steps
  assert.deepEqual(sort.sort, steps(draft).sort)
  assert.deepEqual(retrieves.retrieves, steps(finished).sort.operation.retrieves)
  for (const [key, value] of Object.entries(ask.ask)) assert.deepEqual(steps(finished).ask[key], value)
})

const run = async change => {
  const world = Object.assign(repair.createWorld(), change)
  const limits = []
  const engine = createEngine(readSystem(`${root}/${finished}`), {
    implementations: repair.implementations(world), outside: repair.outside(world), kept: repair.given(), timer: () => new Promise(pass => limits.push(pass))
  })
  const customer = { name: 'Ada', phone: '555-0100' }
  const pending = engine.start('org.example.repair-bicycle', { authority: 'customer', parameters: { customer, bicycle: { description: 'Blue', problem: 'Brakes' } } })
  if (world.customer() === null) { await new Promise(done => setTimeout(done, 5)); limits.forEach(pass => pass()) }
  const { data } = await pending
  await engine.settle()
  return { data, told: world.messages.map(message => message.repaired ?? false) }
}

test('the workshop repairs below the limit, asks above it, and tells the customer in every case', async () => {
  assert.deepEqual(await run({ price: 5000, customer: () => false }), { data: { price: 5000, repaired: true }, told: [true] })
  assert.deepEqual(await run({ price: 5001 }), { data: { price: 5001, accepted: true, repaired: true }, told: [true] })
  assert.deepEqual(await run({ price: 5001, customer: () => false }), { data: { price: 5001, accepted: false }, told: [false] })
  assert.deepEqual(await run({ price: 5001, customer: () => null }), { data: { price: 5001 }, told: [false] })
})
