import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { explore, scriptInputs } from '../tools/explore.mjs'
import { compilePlan } from '../tools/plan.mjs'
import { planExample } from '../tools/plan-example.mjs'
import { checkTree, parseScript, prepareScript, readScript } from '../tools/script.mjs'
import { vectors } from '../tools/scripts-example.mjs'
import { runCase, runScript } from '../tools/test-workflow.mjs'
import { readWorkflow } from '../tools/workflow.mjs'
import { source as advanced } from '../tools/advanced-example.mjs'

const directory = new URL('../examples/scripts/', import.meta.url)
const script = name => new URL(name + '.yaml', directory)
const names = readdirSync(directory).map(file => file.replace('.yaml', '')).sort()
const stored = JSON.parse(readFileSync(new URL('../conformance/scripts.json', import.meta.url)))
// Scripts about one rule. They pass and need not reach every ending step.
const partial = ['orders-tree', 'orders-unusable', 'support-unusable']

test('every example has a passing script that reaches each ending step', () => {
  assert.deepEqual(names, ['advanced', 'coffee-payment', 'coffee-shop', 'order-review', 'orders', 'orders-tree', 'orders-unusable',
    'repeated-review', 'support', 'support-unusable'])
  for (const name of names) {
    const { plan } = readScript(script(name)).bundle
    const results = runScript(script(name))
    for (const result of results) assert.deepEqual(result.problems, [], name + ': ' + result.name)
    if (!partial.includes(name)) assert.deepEqual([...new Set(results.map(result => result.step))].sort(),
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
  const flagged = run('explore.mjs', fileURLToPath(script('advanced')))
  assert.equal(flagged.status, 1)
  assert.equal(JSON.parse(flagged.stdout).flags[0].code, 'ORDER_DEPENDENT')
  const clean = run('explore.mjs', fileURLToPath(script('repeated-review')))
  assert.equal(clean.status, 0)
  assert.deepEqual(JSON.parse(clean.stdout), stored.scripts['repeated-review'].explore)
})

test('the committed vectors match the generator', () => {
  assert.deepEqual(vectors(), stored)
})

// What a changed script gives: the code that refuses it, the problems of its
// one case, or the error of the explorer.
const told = name => {
  const { error, cases, explore: report } = stored.changed.find(vector => vector.name === name)
  return error ?? (cases ? cases[0].problems.join() || cases[0].status + ' ' + cases[0].step : report.error ?? report.endings)
}

test('every stored report is complete, so its endings, flags and exit code can be compared', () => {
  const reports = [...Object.values(stored.scripts), ...stored.changed].map(vector => vector.explore).filter(report => report && !report.error)
  assert.equal(reports.length, 12)
  for (const report of reports) assert.equal(report.complete, true)
  // What a report fixes: the endings reached, the ending steps never
  // reached, and the code and detail of each flag.
  assert.deepEqual(reports.map(({ endings, unreached, flags }) => [Object.keys(endings).length, unreached, flags.map(flag => flag.code + ' ' + flag.detail)]), [
    [5, [], ['ORDER_DEPENDENT checks terminated permanent SCRIPTED or unresolved terminated unresolved']], [5, [], []], [10, [], []], [4, [], []],
    [3, [], []], [3, [], []], [4, [], []], [3, [], []], [3, [], []],
    [2, ['failed'], []], [1, ['done', 'failed'], ['EVALUATION_FAULT review/0: route MISSING_VALUE']],
    [0, ['done', 'failed'], ['RUN_LIMIT review/0: no ending', 'STUCK no ending']]])
})

test('a 1.0 workflow starts every call of a window before one finishes', () => {
  // Two items in a window of four. Each combination of answers has two
  // orders, and the order never decides the ending.
  assert.deepEqual(stored.scripts['repeated-review'].explore, { runs: 22, complete: true, endings: {
    'assemble terminated permanent': 2, 'complete returned': 2, 'review terminated permanent': 10, 'unresolved terminated unresolved': 8
  }, unreached: [], flags: [] })
  // Three items, two at a time. The third starts when one of the first two
  // has finished, so 1.0 has fewer orders than 1.1 and still depends on them.
  const [first, later] = ['1.0.0', '1.1.0'].map(version => explore(join(version), inputs))
  assert.deepEqual([first.runs, later.runs], [56, 111])
  for (const report of [first, later]) assert.deepEqual([...new Set(report.flags.map(flag => flag.code))], ['ORDER_DEPENDENT'])
})

test('an answer that cannot be used ends the call by its declared effects', () => {
  const ends = name => Object.fromEntries(stored.scripts[name].cases.map(({ name, problems, status, step, value }) =>
    [name, problems.length ? problems : [status, step, JSON.stringify(value.value ?? value)]]))
  assert.deepEqual(ends('orders-unusable'), {
    // A write with a status operation. The report decides.
    'the status report supplies the receipt': ['returned', 'placed', '{"receipt":"R1"}'],
    'the status report says that the charge was declined': ['terminated', 'declined', '{"reason":"no funds"}'],
    'the status report says that nothing was charged': ['terminated', 'unavailable', '{"code":"RETRY_EXHAUSTED","step":"charge"}'],
    // A write without one takes the fault edge. The code names the form.
    'a review that answers something else is not asked again': ['terminated', 'unavailable', '{"code":"INVALID_OUTPUT","step":"review"}'],
    'a review that fails with an undeclared error is not asked again': ['terminated', 'unavailable', '{"code":"INVALID_ERROR","step":"review"}']
  })
  assert.deepEqual(ends('support-unusable'), {
    'a label that the contract does not have': ['terminated', 'unresolved', '{"edge":"fault","step":"classify"}'],
    'a declared error with a payload that does not fit': ['terminated', 'unresolved', '{"edge":"fault","step":"classify"}']
  })
  assert.deepEqual(Object.fromEntries(['answer that fits, given as unusable', 'declared error that fits, given as unusable',
    'write with a status operation without a report', 'report for a write without a status operation', 'report for another key',
    'report that cannot tell', 'unusable answer in a 1.0.0 workflow', 'unusable answer in a 1.1.0 workflow',
    'unusable answer for an approval'].map(name => [name, told(name)])), {
    'answer that fits, given as unusable': 'INVALID_ANSWER charge USABLE',
    'declared error that fits, given as unusable': 'INVALID_ANSWER charge USABLE',
    'write with a status operation without a report': 'INVALID_ANSWER charge MISSING_REPORT',
    'report for a write without a status operation': 'INVALID_ANSWER review UNEXPECTED_REPORT',
    'report for another key': 'INVALID_ANSWER charge INVALID_REPORT',
    'report that cannot tell': 'UNCERTAIN charge',
    'unusable answer in a 1.0.0 workflow': 'INVALID_ANSWER validatePayment UNSUPPORTED_VERSION',
    'unusable answer in a 1.1.0 workflow': 'INVALID_ANSWER review/0 UNSUPPORTED_VERSION',
    'unusable answer for an approval': 'INVALID_ANSWER ask EXPECTED_SIGNAL'
  })
})

test('a case runs through the workflows that answer its calls', () => {
  const tree = readScript(script('orders-tree'))
  assert.deepEqual([...tree.workflows.values()].map(child => child.path), ['../orders/review.yaml'])
  // The reviewer comes from the approval inside the review, not from the script.
  const [approved] = tree.script.cases
  const { entries } = runCase(tree, approved)
  assert.deepEqual(entries.map(entry => entry.step + ' ' + entry.edge), ['compare success', 'large then', 'review success', 'charge success', 'placed returned'])
  // What the caller gets is written in the called workflow, not in the script.
  assert.deepEqual(stored.scripts['orders-tree'].cases.map(({ status, step, value }) => [status, step, JSON.stringify(value.value ?? value)]), [
    ['returned', 'placed', '{"receipt":"R1"}'],
    ['terminated', 'declined', '{"reason":"rejected by the reviewer"}'],
    ['terminated', 'declined', '{"reason":"nobody decided in two days"}'],
    // A fault of a call inside keeps its class and code.
    ['terminated', 'unavailable', '{"code":"OFFLINE","step":"review"}'],
    ['returned', 'placed', '{"receipt":"R1"}'],
    ['returned', 'placed', '{"receipt":"R1"}']
  ])
  assert.deepEqual(Object.fromEntries(['answers for the leaves only, without the workflow', 'answers of the called workflow beside its step',
    'answers under the step, without the workflow', 'step of the called workflow without an answer',
    'answer inside the called workflow that its contract forbids', 'answers under a step that no workflow answers',
    'answer for the step that the workflow never gives', 'order of the calls inside the called workflow', 'the same workflow listed twice',
    'listed workflow that nothing calls', 'listed workflow that calls itself'].map(name => [name, told(name)])), {
    'answers for the leaves only, without the workflow': 'UNANSWERED review',
    'answers of the called workflow beside its step': 'UNANSWERED review.notify',
    'answers under the step, without the workflow': 'INVALID_ANSWER review NO_WORKFLOW',
    'step of the called workflow without an answer': 'UNANSWERED review.ask',
    'answer inside the called workflow that its contract forbids': 'INVALID_ANSWER review.notify INVALID_PAYLOAD',
    'answers under a step that no workflow answers': 'INVALID_ANSWER charge NO_WORKFLOW',
    // One answer for the step is checked against the contract alone. The
    // result says that the workflow did not run.
    'answer for the step that the workflow never gives': 'returned placed',
    'order of the calls inside the called workflow': 'returned placed',
    'the same workflow listed twice': 'AMBIGUOUS_WORKFLOW ../orders/review.yaml ../orders/./review.yaml',
    'listed workflow that nothing calls': 'UNUSED_WORKFLOW ../orders/workflow.yaml',
    'listed workflow that calls itself': 'CYCLE self.json'
  })
})

test('a case says which workflows it did not run, and has no answer that nothing took', () => {
  const tree = readScript(script('orders-tree'))
  const [approved, rejected, , down, stub, small] = tree.script.cases
  const result = (item, change = {}, options) => {
    const { problems, stubbed } = runCase(tree, { ...item, answers: { ...item.answers, ...change } }, options)
    return [problems, stubbed]
  }
  // An answer for the step wins, and the case passes. It names the answer.
  assert.deepEqual(result(stub), [[], ['review']])
  assert.deepEqual(result(stub, {}, { whole: true }), [['STUBBED review'], ['review']])
  assert.deepEqual(result(approved, {}, { whole: true }), [[], []])
  // An answer that cannot be used stands in for the workflow as well.
  assert.deepEqual(result(stub, { review: { unusable: { ok: 7 } } }, { whole: true })[1], ['review'])
  assert.deepEqual(stored.scripts['orders-tree'].cases.map(item => item.stubbed), [[], [], [], [], ['review'], []])
  for (const name of names) if (name !== 'orders-tree')
    assert.deepEqual(stored.scripts[name].cases.flatMap(item => item.stubbed), [], name)

  assert.deepEqual(result(approved, { ship: { ok: {} } }), [['UNKNOWN_STEP ship'], []])
  assert.deepEqual(result(rejected, { charge: { ok: { receipt: 'R1' } } }), [['UNUSED_ANSWER charge'], []])
  // A step that decides takes no answer.
  assert.deepEqual(result(small, { compare: { ok: {} } }), [['UNUSED_ANSWER compare'], []])
  // Inside a called workflow the same holds, by the steps of that workflow.
  assert.deepEqual(result(down, { review: { answers: { ...down.answers.review.answers, ask: { signal: { kind: 'approved' } }, charge: { ok: {} } } } }),
    [['UNKNOWN_STEP review.charge', 'UNUSED_ANSWER review.ask'], []])
  // Answers under one that nothing took are not read.
  assert.deepEqual(result(small, { review: { answers: { nothing: { ok: {} } } } }), [['UNUSED_ANSWER review'], []])
  // A key named like a missing value is a key like any other.
  assert.deepEqual(result(approved, { undefined: { ok: {} } }), [['UNKNOWN_STEP undefined'], []])
  // The order: what differs from the expectation, unknown steps, unused
  // answers, then what stood in for a workflow.
  assert.deepEqual(told('every kind of problem in one case'),
    'step is "placed", expected "declined",UNKNOWN_STEP pack ship,UNUSED_ANSWER compare,STUBBED review')
  assert.deepEqual(Object.fromEntries(['answer for the step, when the whole tree is required', 'answers under the step, when the whole tree is required',
    'answer for a step that does not exist', 'answer that no call took', 'answer for a step that takes none',
    'answer for an item that does not exist', 'answer for the step beside one for each item',
    'answers under a step that the run never reaches', 'answers inside the called workflow that nothing took'].map(name => [name, told(name)])), {
    'answer for the step, when the whole tree is required': 'STUBBED review',
    'answers under the step, when the whole tree is required': 'returned placed',
    'answer for a step that does not exist': 'UNKNOWN_STEP ship',
    'answer that no call took': 'UNUSED_ANSWER charge',
    'answer for a step that takes none': 'UNUSED_ANSWER compare',
    'answer for an item that does not exist': 'UNUSED_ANSWER review/2',
    'answer for the step beside one for each item': 'UNUSED_ANSWER review',
    'answers under a step that the run never reaches': 'UNUSED_ANSWER review',
    'answers inside the called workflow that nothing took': 'UNKNOWN_STEP review.call,UNUSED_ANSWER review.ask'
  })
  // The command prints them, and `--whole` makes the case fail.
  const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../tools/test-workflow.mjs', import.meta.url)), ...args],
    { encoding: 'utf8' })
  const plain = run(fileURLToPath(script('orders-tree')))
  assert.equal(plain.status, 0, plain.stderr)
  assert.match(plain.stdout, /^ok .*one answer for the whole review still works\n {5}stubbed: review$/m)
  const whole = run('--whole', fileURLToPath(script('orders-tree')))
  assert.equal(whole.status, 1)
  assert.match(whole.stdout, /^FAIL .*one answer for the whole review still works\n {5}stubbed: review\n {5}STUBBED review$/m)
  assert.equal(whole.stdout.match(/^ok /gm).length, 5)
})

// A stored script with the workflows that are written beside it.
const prepared = name => {
  const { script: document, files = {} } = stored.changed.find(vector => vector.name === name)
  return prepareScript(document, directory, path => files[path] ?? readFileSync(new URL(path, directory), 'utf8'))
}

test('a 1.1.0 workflow answers the calls of a 1.2.0 workflow', () => {
  const name = '1.1.0 workflow that answers the calls of a 1.2.0 workflow, with the answers under the step for every item'
  const tree = prepared(name)
  assert.deepEqual([tree.bundle.plan.schemaVersion, ...[...tree.workflows.values()].map(child => child.bundle.plan.schemaVersion)], ['1.2.0', '1.1.0'])
  // The first requirement is urgent, so only its review asks for a report.
  // Both take their answers from the same place.
  const [item] = tree.script.cases
  const { problems, stubbed, status, value, entries } = runCase(tree, item)
  assert.deepEqual([problems, stubbed, status], [[], [], 'returned'])
  assert.deepEqual(value, { findings: [{ kind: 'success', value: { kind: 'reviewed' } }, { kind: 'success', value: { kind: 'reviewed' } }] })
  assert.deepEqual(entries.map(entry => entry.step + ' ' + entry.edge), ['review success', 'done returned'])
  assert.deepEqual(told(name), 'returned done')
  assert.deepEqual(told('answers under the step that no item takes'), 'UNUSED_ANSWER review.look')
  // What the 1.1.0 workflow ends with reaches the 1.2.0 workflow by the
  // outcome table: a declared error is collected, a fault ends the run.
  const answered = look => runCase(tree, { ...item, answers: { review: { answers: { look } } }, expect: {} })
  assert.deepEqual(answered({ error: { code: 'unresolved', value: { reason: 'unclear' } } }).value.findings[0],
    { kind: 'error', code: 'unresolved', value: { reason: 'no report' } })
  const down = answered({ fault: { classification: 'transient', code: 'OFFLINE' } })
  assert.deepEqual([down.status, down.step, down.value], ['terminated', 'review', { fault: 'transient', code: 'OFFLINE' }])
  // An answer that cannot be used is a rule of 1.2.0, also under a 1.2.0 parent.
  assert.deepEqual(answered({ unusable: { ok: 7 } }).problems, ['INVALID_ANSWER review/0.look UNSUPPORTED_VERSION'])
  // The explorer takes the endings of the 1.1.0 workflow as its samples.
  const { explore: report } = stored.changed.find(vector => vector.name === 'report of a 1.1.0 workflow under a 1.2.0 workflow')
  assert.deepEqual([report.complete, Object.keys(report.endings), report.unreached, report.flags],
    [true, ['done returned', 'review terminated permanent'], ['failed'], []])
  const absent = stored.changed.find(vector => vector.name === 'value that is absent inside the called workflow').explore
  assert.deepEqual(absent.flags.map(flag => flag.code + ' ' + flag.detail), ['EVALUATION_FAULT review/0: route MISSING_VALUE'])
})

test('two tables with the same content are two tables', () => {
  const name = 'two tables with the same content, of which the second takes nothing'
  assert.equal(told(name), 'UNUSED_ANSWER review/1.look')
  // The stored script has the table twice. An alias in a file gives one
  // object at both places, which must not make them one table.
  const tree = prepared(name)
  const [item] = tree.script.cases
  const same = { look: { ok: { pages: 1 } } }
  const shared = { ...item, answers: { 'review/0': { answers: same }, 'review/1': { answers: same } } }
  assert.deepEqual(item.answers, shared.answers)
  for (const written of [item, shared]) assert.deepEqual(runCase(tree, written).problems, ['UNUSED_ANSWER review/1.look'])
  // The same object under two steps that both take it is no problem.
  assert.deepEqual(runCase(tree, { ...item, input: { title: 'list', requirements: [{ urgent: true }, { urgent: true }] }, answers: shared.answers }).problems, [])
})

test('a script file is plain data', () => {
  assert.deepEqual(stored.texts.map(({ name, error }) => [name, error]), [
    ['anchor and alias', 'UNSUPPORTED_YAML 8:21'], ['anchor that nothing uses', 'UNSUPPORTED_YAML 8:21'], ['tag', 'UNSUPPORTED_YAML 6:39'],
    ['YAML 1.1', 'UNSUPPORTED_YAML 1:1'], ['key that is a number', 'INVALID_KEY 6:38'], ['key with an anchor', 'INVALID_KEY 8:13'],
    ['number that is no number', 'INVALID_NUMBER 6:33'], ['number that is not finite', 'INVALID_NUMBER 6:33'],
    ['whole number that a double does not hold', 'INVALID_NUMBER 6:33'], ['key written twice', 'INVALID_SCRIPT']])
  for (const { name, text, error } of stored.texts)
    assert.throws(() => parseScript(text), ({ message }) => error === 'INVALID_SCRIPT' ? message.startsWith(error + ' ') : message === error, name)
  // A workflow with the same text is refused with the same code.
  const review = readFileSync(new URL('../examples/workflows/repeated-review.yaml', import.meta.url), 'utf8')
  assert.throws(() => readWorkflow(review.replace('start: review', 'start: &x review')), { code: 'UNSUPPORTED_YAML' })
  assert.throws(() => parseScript('schemaVersion: &x 1.0.0\n'), { message: 'UNSUPPORTED_YAML 1:19' })
  // Every example is plain data, and a fraction is a number like any other.
  for (const name of names) parseScript(readFileSync(script(name), 'utf8'))
  assert.deepEqual(parseScript('{ "a": [1.5, -2, 1e3, "x", null, true] }'), { a: [1.5, -2, 1000, 'x', null, true] })
})

test('a name in order that no call has is a problem', () => {
  assert.equal(told('names in order that no call has'), 'UNUSED_ORDER review.review ship')
  const tree = readScript(script('orders-tree'))
  const [approved] = tree.script.cases
  const ordered = (order, inner) => runCase(tree, { ...approved, order,
    answers: { ...approved.answers, review: { ...approved.answers.review, ...(inner && { order: inner }) } } }).problems
  assert.deepEqual(ordered(['charge', 'review'], ['ask', 'notify']), [])
  assert.deepEqual(ordered(['review/0']), ['UNUSED_ORDER review/0'])
  assert.deepEqual(ordered(['notify'], ['charge']), ['UNUSED_ORDER notify review.charge'])
  // It comes after an unused answer and before a stubbed one.
  const all = runCase(tree, { ...approved, order: ['ship'], answers: { ...approved.answers, review: { ok: { reviewer: 'alice' } }, ship: { ok: {} } } }, { whole: true })
  assert.deepEqual(all.problems, ['UNKNOWN_STEP ship', 'UNUSED_ORDER ship', 'STUBBED review'])
})

test('a run has a number of turns, and one more is RUN_LIMIT', () => {
  assert.deepEqual(['run that takes as many turns as it may', 'run that needs one more turn', 'called workflow that takes as many turns as it may',
    'called workflow that needs one more turn'].map(name => [stored.changed.find(vector => vector.name === name).turns, told(name)]),
  [[2, 'returned placed'], [1, 'RUN_LIMIT'], [4, 'returned placed'], [3, 'RUN_LIMIT review']])
  // Each claim and each answer is a turn, in each workflow on its own.
  const tree = readScript(script('orders-tree'))
  const [approved, , , , , small] = tree.script.cases
  const problems = (item, turns) => runCase(tree, item, { turns }).problems
  assert.deepEqual([0, 1, 2, 3].map(turns => problems(small, turns)), [['RUN_LIMIT'], ['RUN_LIMIT'], [], []])
  assert.deepEqual([1, 2, 3, 4].map(turns => problems(approved, turns)), [['RUN_LIMIT'], ['RUN_LIMIT review'], ['RUN_LIMIT review'], []])
  assert.deepEqual(problems(approved), [])
  // At the limit a run is uncertain before it is over the limit, and over
  // the limit before its next call is asked for an answer.
  assert.deepEqual(['call without an answer at the limit', 'call without an answer before the limit is reached',
    'report that cannot tell, at the limit', 'report that cannot tell, one turn before'].map(name => [stored.changed.find(vector => vector.name === name).turns, told(name)]),
  [[1, 'RUN_LIMIT'], [2, 'UNANSWERED charge'], [2, 'UNCERTAIN charge'], [1, 'RUN_LIMIT']])
  // A call whose workflow reaches no ending has nothing to try.
  const stuck = stored.changed.find(vector => vector.name === 'called workflow that reaches no ending within the turns')
  assert.equal(stuck.turns, 2)
  assert.deepEqual([stuck.explore.complete, stuck.explore.endings, stuck.explore.unreached, stuck.explore.flags.map(flag => flag.code + ' ' + flag.detail)],
    [true, {}, ['done', 'failed'], ['RUN_LIMIT review/0: no ending', 'STUCK no ending']])
  const workflow = prepared(stuck.name)
  assert.deepEqual(explore(workflow, scriptInputs(workflow), { turns: 3 }).flags.map(flag => flag.code), ['RUN_LIMIT', 'STUCK'])
  assert.deepEqual(explore(workflow, scriptInputs(workflow), { turns: 4 }).flags, [])
  const run = (tool, ...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../tools/' + tool, import.meta.url)), ...args], { encoding: 'utf8' })
  const limited = run('test-workflow.mjs', '--max-turns', '3', fileURLToPath(script('orders-tree')))
  assert.equal(limited.status, 1)
  assert.match(limited.stdout, /^ {5}RUN_LIMIT review$/m)
  assert.equal(JSON.parse(run('explore.mjs', fileURLToPath(script('orders')), '--max-turns', '1').stdout).flags[0].code, 'RUN_LIMIT')
})

test('every code of a script has a vector', () => {
  const text = JSON.stringify(stored)
  for (const code of ['INVALID_SCRIPT', 'AMBIGUOUS_WORKFLOW', 'UNUSED_WORKFLOW', 'WRONG_PORT', 'CYCLE', 'WORKFLOW_DEPTH', 'UNANSWERED', 'INVALID_ANSWER',
    'UNCERTAIN', 'RUN_LIMIT', 'STUCK', 'EXPECTED_SIGNAL', 'WRONG_SIGNAL', 'NO_WORKFLOW', 'USABLE', 'MISSING_REPORT', 'UNEXPECTED_REPORT',
    'INVALID_REPORT', 'UNSUPPORTED_VERSION', 'INVALID_PAYLOAD', 'UNKNOWN_ERROR', 'UNKNOWN_STEP', 'UNUSED_ANSWER', 'STUBBED', 'MISSING_SAMPLE',
    'ORDER_DEPENDENT', 'EVALUATION_FAULT']) assert.ok(text.includes(code), code)
  assert.deepEqual(Object.fromEntries(['listed workflow that provides the operation with other permissions', 'chain of 8 workflows',
    'chain of 9 workflows', 'answer in two forms', 'listed workflow that does not compile', 'error that the contract does not declare',
    'timeout for a call', 'decision for a wait', 'reply for an approval', 'declared error without a sample'].map(name => [name, told(name)])), {
    'listed workflow that provides the operation with other permissions': 'WRONG_PORT other.json',
    'chain of 8 workflows': 'returned done',
    'chain of 9 workflows': 'WORKFLOW_DEPTH',
    // After this code a tool gives its own words, so the vector has the code alone.
    'answer in two forms': 'INVALID_SCRIPT',
    'listed workflow that does not compile': 'INVALID_WORKFLOW /provides at old.json:1:87',
    'error that the contract does not declare': 'INVALID_ANSWER charge UNKNOWN_ERROR',
    // A signal of the wrong kind has a code, whatever the step is.
    'timeout for a call': 'INVALID_ANSWER validatePayment WRONG_SIGNAL',
    'decision for a wait': 'INVALID_ANSWER response WRONG_SIGNAL',
    'reply for an approval': 'INVALID_ANSWER ask WRONG_SIGNAL',
    'declared error without a sample': 'MISSING_SAMPLE charge declined'
  })
})

test('a chain of workflows in a script is as long as a package allows', () => {
  // Workflow i provides operation i and calls operation i + 1.
  const operation = i => ({ contract: 'https://contracts.example.org/chain/1', operation: 'o' + i })
  const chain = (length, change = () => {}) => {
    const workflows = new Map()
    const links = Array.from({ length }, (_, i) => ({ path: 'w' + i, workflows,
      bundle: { plan: { provides: operation(i), nodes: i < length - 1 ? [{ id: 'go', slot: 'next', operation: operation(i + 1) }] : [] } } }))
    change(links)
    for (const link of links.slice(1)) workflows.set(JSON.stringify(Object.values(operation(Number(link.path.slice(1))))), link)
    return links[0]
  }
  checkTree(chain(8))
  assert.throws(() => checkTree(chain(9)), /^Error: WORKFLOW_DEPTH$/)
  assert.throws(() => checkTree(chain(3, links => { links[2].bundle.plan.nodes = [{ id: 'go', slot: 'next', operation: operation(1) }] })), /^Error: CYCLE w1$/)
  assert.throws(() => checkTree(chain(3, links => { links[1].bundle.plan.provides = { ...operation(1), effects: 'read' } })), /^Error: WRONG_PORT w1$/)
})

test('the explorer takes the endings of a called workflow as the samples of the call', () => {
  const tree = readScript(script('orders-tree'))
  const report = explore(tree, scriptInputs(tree))
  assert.deepEqual(report, stored.scripts['orders-tree'].explore)
  // The review ends in four ways: approved, rejected, expired and the fault
  // of its one call. With the charge that makes nine runs for the two inputs.
  assert.deepEqual(report, { runs: 9, complete: true, endings: {
    'declined terminated declined': 4, 'placed returned': 2, 'unavailable terminated unavailable': 3
  }, unreached: [], flags: [] })
  assert.deepEqual(Object.fromEntries(['samples for the leaves only, without the workflow', 'call inside the workflow without a sample',
    'sample for the step that wins over the workflow'].map(name => [name, told(name)])), {
    'samples for the leaves only, without the workflow': 'MISSING_SAMPLE review',
    'call inside the workflow without a sample': 'MISSING_SAMPLE review.notify',
    'sample for the step that wins over the workflow': report.endings
  })
  // A flag inside the called workflow is a flag of the caller. This review
  // sends an empty order to the desk, which its contract forbids.
  const review = readFileSync(new URL('../orders/review.yaml', directory), 'utf8')
  const empty = review.replace('input: { from: /input }', "input: { object: { order: { value: '' }, amount: { from: /input/amount } } }")
  assert.notEqual(empty, review)
  const broken = prepareScript({ ...tree.script, workflows: ['empty.yaml'] }, directory,
    path => path === 'empty.yaml' ? empty : readFileSync(new URL(path, directory), 'utf8'))
  assert.deepEqual(explore(broken, scriptInputs(broken)), { runs: 4, complete: true, endings: {
    'declined terminated declined': 1, 'placed returned': 1, 'unavailable terminated unavailable': 2
  }, unreached: [], flags: [{ code: 'EVALUATION_FAULT', detail: 'review: notify INVALID_BINDING_RESULT', answers: { review: { answers: {} } } }] })
})

test('the explorer tries declared errors in the canonical order of their codes', () => {
  // The same plan with the errors of each operation written the other way
  // round. A declined refund is explained and an unavailable one is not.
  const support = readScript(script('support'))
  const reversed = structuredClone(support.bundle)
  for (const node of reversed.plan.nodes) if (node.operation)
    node.operation.errors = Object.fromEntries(Object.entries(node.operation.errors).reverse())
  const codes = bundle => Object.keys(bundle.plan.nodes.find(node => node.id === 'refund').operation.errors)
  assert.deepEqual([codes(support.bundle), codes(reversed)], [['declined', 'unavailable'], ['unavailable', 'declined']])
  // A small bound stops after the first samples of each call.
  const bounded = bundle => explore({ ...support, bundle }, scriptInputs(support), { maxRuns: 2 }).endings
  assert.deepEqual(bounded(support.bundle), { 'refunded returned': 5, 'replied returned': 1 })
  assert.deepEqual(bounded(reversed), bounded(support.bundle))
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

test('an error inside a called workflow names every open call with the calling step', async () => {
  const { inside } = await import('../tools/script.mjs')
  const thrown = run => {
    try {
      run()
    } catch (error) {
      return error.message
    }
  }
  const fail = message => () => { throw Error(message) }
  assert.equal(thrown(() => inside('review', fail('UNCERTAIN notify'))), 'UNCERTAIN review.notify')
  assert.equal(thrown(() => inside('review', fail('UNCERTAIN notify ask/0 ask/1'))), 'UNCERTAIN review.notify review.ask/0 review.ask/1')
  // Two levels down, each name gets both calls.
  assert.equal(thrown(() => inside('order', () => inside('review', fail('UNCERTAIN notify ask')))), 'UNCERTAIN order.review.notify order.review.ask')
  // What follows the step of another code is detail and stays.
  assert.equal(thrown(() => inside('review', fail('WRONG_SIGNAL ask expected approved'))), 'WRONG_SIGNAL review.ask expected approved')
  assert.equal(thrown(() => inside('review', fail('STUCK'))), 'STUCK review')
})
