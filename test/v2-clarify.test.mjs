// The questions that somebody asks before the work on a part of a document.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { clarify, kinds, questions, roles, things } from '../tools/v2/clarify.mjs'
import { readSystem } from '../tools/v2/read.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const example = name => readSystem(`${root}examples/v2/${name}.yaml`)
const short = asked => asked.map(one => [one.address, one.open ? 'open' : 'read', one.code, ...one.about].join(' ').replaceAll('org.example.', ''))
const run = (...words) => spawnSync(process.execPath, ['tools/v2/clarify.mjs', ...words], { cwd: root, encoding: 'utf8' })

test('every question can be asked', () => {
  assert.equal(new Set(questions.map(one => one.code)).size, questions.length)
  const has = Object.fromEntries(things(example('refund/sops')).map(thing => [thing.kind, Object.keys(thing.has)]))
  for (const { code, of, for: whom, when = [], unless = [], about, ask, answer } of questions) {
    assert.ok(kinds.includes(of) && whom.length && whom.every(role => roles.includes(role)) && ask && answer, code)
    for (const name of [...when, ...unless, ...(about ? [about] : [])]) assert.ok(has[of].includes(name), `${code}: ${name}`)
  }
})

test('a draft is asked for what it leaves open', () => {
  assert.deepEqual(short(clarify(example('repair/first-draft'), 'repair-bicycle', 'writer')).filter(line => line.includes(' open ')), [
    'repair-bicycle.start open NOBODY estimate-repair',
    'repair-bicycle.start open HOW_LONG estimate-repair',
    'repair-bicycle.start open ON_FAILURE estimate-repair',
    'repair-bicycle.sort open DATA_IN price',
    'repair-bicycle.ask open NOBODY accept-price',
    'repair-bicycle.ask open HOW_LONG accept-price',
    'repair-bicycle.ask open ON_FAILURE accept-price',
    'repair-bicycle.answered open DATA_IN accepted',
    'repair-bicycle.repair open NOBODY do-repair',
    'repair-bicycle.repair open HOW_LONG do-repair',
    'repair-bicycle.repair open ON_FAILURE do-repair',
    'repair-bicycle.tell open NOBODY tell-customer'
  ])
})

test('each role gets its own questions, and what is written is not asked', () => {
  const system = example('refund/sops')
  assert.deepEqual(short(clarify(system, 'handle-refund.sort', 'builder')), [
    'handle-refund.sort read RULE refuse approve pay',
    'handle-refund.sort read RULE_KNOWS proposal limit'
  ])
  assert.deepEqual(short(clarify(system, 'pay-refund', 'builder')), [
    'pay-refund.start read CANNOT_BE_DONE',
    'pay-refund.start read DONE_TWICE',
    'pay-refund.start read ACCESS',
    'pay-refund.start read TRIAL'
  ])
  // Looking an order up is repeatable, so nobody asks whether it does harm.
  assert.deepEqual(short(clarify(system, 'find-order.start', 'builder')), ['find-order.start read CANNOT_BE_DONE', 'find-order.start read ACCESS'])
  assert.deepEqual(short(clarify(system, 'support.desk', 'operator')).slice(0, 2), ['support.desk open SETTING limit', 'support.desk read PERSON'])
  // Without a name and a role, everything is asked.
  assert.equal(clarify(system).length, clarify(system, system.root.id).length)
})

test('the command prints the questions of a kind and of a document, and says what it cannot find', () => {
  const kind = run('step', '--as', 'writer')
  assert.equal(kind.status, 0)
  assert.match(kind.stdout, /^About every step\n {2}NOBODY\n/)
  const one = run('examples/v2/repair/first-draft.yaml', 'repair-bicycle.start')
  assert.match(one.stdout, /^org\.example\.repair-bicycle\.start\n {2}open {2}NOBODY: org\.example\.estimate-repair\n/)
  assert.match(one.stdout, /3 open: /)
  for (const [words, code] of [
    [['examples/v2/refund/sops.yaml', 'nothing'], /^NOT_FOUND /],
    [['examples/v2/refund/sops.yaml', 'start'], /^NOT_ONE /],
    [['nowhere.yaml'], /^UNREADABLE /],
    [['step', '--as', 'cook'], /^USAGE /],
    [['step', 'start'], /^USAGE /]
  ]) {
    const { status, stderr } = run(...words)
    assert.equal(status, 2)
    assert.match(stderr, code)
  }
})
