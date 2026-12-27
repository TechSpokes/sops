import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { explore, scriptInputs } from '../tools/explore.mjs'
import { compilePlan } from '../tools/plan.mjs'
import { planExample } from '../tools/plan-example.mjs'
import { readScript } from '../tools/script.mjs'
import { runCase, runScript } from '../tools/test-workflow.mjs'
import { readWorkflow } from '../tools/workflow.mjs'
import { source as advanced } from '../tools/advanced-example.mjs'

const directory = new URL('../examples/scripts/', import.meta.url)
const script = name => new URL(name + '.yaml', directory)
const names = readdirSync(directory).map(file => file.replace('.yaml', ''))

test('every example has a passing script that reaches each ending step', () => {
  assert.deepEqual(names, ['advanced', 'coffee-payment', 'coffee-shop', 'order-review', 'orders', 'repeated-review', 'support'])
  for (const name of names) {
    const { plan } = readScript(script(name)).bundle
    const results = runScript(script(name))
    for (const result of results) assert.deepEqual(result.problems, [], name + ': ' + result.name)
    assert.deepEqual([...new Set(results.map(result => result.step))].sort(),
      plan.nodes.filter(node => node.return || node.fail).map(node => node.id), name)
  }
  const paths = runScript(script('coffee-shop')).map(({ entries }) => entries.map(e => e.step + ' ' + e.edge).join())
  assert.equal(new Set(paths).size, 8)
})

test('a wrong case says why', () => {
  const workflow = readScript(script('coffee-payment'))
  const [declined] = workflow.script.cases
  const problems = change => runCase(workflow, { ...declined, ...change }).problems
  assert.deepEqual(problems({ answers: {} }), ['UNANSWERED validatePayment'])
  assert.deepEqual(problems({ expect: { status: 'returned' } }), ['status is "terminated", expected "returned"'])
  assert.deepEqual(problems({ answers: { validatePayment: { ok: 'paid' } } }), ['INVALID_ANSWER validatePayment INVALID_PAYLOAD'])
  assert.deepEqual(problems({ answers: { validatePayment: { error: { code: 'late', value: {} } } } }),
    ['INVALID_ANSWER validatePayment UNKNOWN_ERROR'])
  assert.deepEqual(problems({ answers: { validatePayment: { signal: { kind: 'approved' } } } }), ['INVALID_ANSWER validatePayment WRONG_SIGNAL'])
  assert.deepEqual(problems({ answers: { validatePayment: { fault: {} } }, expect: { status: 'terminated', fault: 'permanent' } }), [])
})

test('the commands report failure with their exit code', () => {
  const run = (tool, ...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../tools/' + tool, import.meta.url)), ...args],
    { encoding: 'utf8' })
  const passed = run('test-workflow.mjs', fileURLToPath(script('support')))
  assert.equal(passed.status, 0, passed.stderr)
  assert.equal(passed.stdout.match(/^ok /gm).length, 3)
  const flagged = run('explore.mjs', fileURLToPath(script('repeated-review')))
  assert.equal(flagged.status, 1)
  assert.equal(JSON.parse(flagged.stdout).flags[0].code, 'ORDER_DEPENDENT')
})

test('exploring the coffee shop and the support example reaches every ending without a flag', () => {
  for (const name of ['coffee-shop', 'support']) {
    const workflow = readScript(script(name))
    const { complete, unreached, flags, endings } = explore(workflow, scriptInputs(workflow))
    assert.deepEqual({ complete, unreached, flags }, { complete: true, unreached: [], flags: [] })
    if (name === 'coffee-shop') for (const ending of ['complete returned', 'paymentFailed terminated declined', 'serviceFailed terminated unavailable'])
      assert.ok(endings[ending], ending)
  }
})

// Three items, two at a time. One declares an error and another has a fault.
function join(schemaVersion) {
  const base = readWorkflow(advanced)
  const { item } = base.steps.review.map
  const steps = {
    go: { call: 'reviewer', input: { from: '/input/requirements' }, map: { item, join: 'requireAll', maxConcurrency: 2 },
      success: 'ok', error: 'soft' },
    ok: { return: { value: { result: 'ok' } } }, soft: { return: { value: { result: 'handled' } } }
  }
  const { sources, ...deps } = planExample()
  return { bundle: compilePlan(JSON.stringify({ ...base, schemaVersion, start: 'go', steps }), { sources, ...deps }), sources,
    script: { samples: { go: { ok: {}, errors: { unresolved: {} } } } } }
}
const inputs = [{ title: 't', requirements: [{}, {}, {}] }]

test('the explorer finds the order dependence of 1.1 joins and none in 1.2', () => {
  const old = explore(join('1.1.0'), inputs)
  assert.ok(old.complete)
  assert.deepEqual([...new Set(old.flags.map(flag => flag.code))], ['ORDER_DEPENDENT'])
  const fixed = explore(join('1.2.0'), inputs)
  assert.ok(fixed.complete)
  assert.deepEqual(fixed.flags, [])
  assert.deepEqual(fixed.unreached, [])
})

test('a small bound switches to a repeatable random sample', () => {
  const run = seed => explore(join('1.1.0'), inputs, { maxRuns: 40, seed })
  const report = run('7')
  assert.equal(report.complete, false)
  assert.equal(report.runs, 80)
  assert.equal(report.seed, '7')
  assert.deepEqual(run('7'), report)
  assert.throws(() => explore({ ...join('1.2.0'), script: {} }, inputs), /MISSING_SAMPLE go\/0/)
})
