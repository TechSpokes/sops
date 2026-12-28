// Vectors for docs/testing.md: what every example script gives, and scripts
// that go wrong. node tools/scripts-example.mjs writes them with the results.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { explore, scriptInputs } from './explore.mjs'
import { loadDependencies } from './plan-example.mjs'
import { parseScript, prepareScript } from './script.mjs'
import { runCases } from './test-workflow.mjs'

const directory = new URL('../examples/scripts/', import.meta.url)
const names = readdirSync(directory).filter(file => file.endsWith('.yaml')).map(file => file.replace('.yaml', '')).sort()
const read = name => parseScript(readFileSync(new URL(name + '.yaml', directory), 'utf8'))

// The cases and, if the script has samples, the report of the explorer.
// `files` holds workflows that are not examples, by their path in the script.
// A script that is changed to show the explorer gives the report alone.
// `options` are those of the commands: `whole` for the cases, `turns` for
// both.
export function results(script, files = {}, reportOnly = false, options) {
  let workflow
  try {
    workflow = prepareScript(script, directory, path => files[path] ?? readFileSync(new URL(path, directory), 'utf8'))
  } catch ({ message }) {
    // After this code a tool gives the reason in its own words.
    return { error: message.startsWith('INVALID_SCRIPT ') ? 'INVALID_SCRIPT' : message }
  }
  const cases = reportOnly ? undefined : runCases(workflow, options).map(({ name, problems, stubbed, status, step, value }) =>
    ({ name, problems, stubbed, ...(status && { status, step, ...(value !== undefined && { value }) }) }))
  if (!script.samples) return { cases }
  try {
    return { ...(cases && { cases }), explore: explore(workflow, scriptInputs(workflow), options) }
  } catch ({ message }) {
    return { ...(cases && { cases }), explore: { error: message } }
  }
}

// One case of an example, changed.
const one = (name, index, change) => {
  const { samples, ...script } = read(name)
  const [item] = script.cases.splice(index, script.cases.length).slice(0, 1)
  script.cases = [item]
  change(item, script)
  return script
}
// A workflow that provides the review and calls the same operation.
const review = { contract: 'https://contracts.example.org/orders/review/1', operation: 'review' }
const self = ({ provides }) => JSON.stringify({ schemaVersion: '1.2.0', id: 'https://example.org/workflows/self/1', provides,
  requires: { next: review }, start: 'go', steps: {
    go: { call: 'next', input: { from: '/input' }, success: 'done', error: 'failed', fault: 'failed' },
    done: { return: { from: '/steps/go/output' } },
    failed: { fail: 'expired', payload: { value: { reason: 'failed' } } } } })

// Workflows over the operations of ../plans, to show what a script refuses.
const plans = loadDependencies(new URL('../plans/', directory))
const port = operation => plans.catalog.find(entry => entry.operation === operation)
const slot = operation => ({ contract: port(operation).contract, operation })
const assembly = { value: { title: 'report', findings: [] } }
// Workflow i of a chain provides operation i - 1 and calls operation i. The
// first provides the checklist, and the last calls nothing.
const operations = ['validate', 'record', 'printReceipt', 'printTicket', 'prepare', 'deliver', 'reviewRequirement', 'assembleReport']
const link = (i, length) => ({ checklist }) => {
  const provides = i ? port(operations[i - 1]) : checklist
  const next = i < length - 1
  return JSON.stringify({ schemaVersion: '1.1.0', id: 'https://example.org/workflows/chain/' + i, provides,
    requires: next ? { next: slot(operations[i]) } : {}, start: next ? 'go' : 'done', steps: {
      ...(next && { go: { call: 'next', input: assembly, success: 'done', error: 'failed' } }),
      done: { return: { value: {} } },
      ...(next && { failed: { fail: Object.keys(provides.errors)[0], payload: { value: {} } } }) } })
}
const chain = length => Object.fromEntries(Array.from({ length }, (_, i) => ['chain' + i + '.json', link(i, length)]))
const chained = length => (item, script) => {
  Object.assign(script, { workflow: 'chain0.json', workflows: Object.keys(chain(length)).slice(1) })
  Object.assign(item, { input: { title: 'chain', requirements: [] }, answers: {}, expect: { status: 'returned', step: 'done' } })
}
// A 1.2.0 workflow that has each requirement reviewed, and workflows that
// review one. The first is of 1.1.0 and asks for a report if the
// requirement is urgent. The second asks twice, whatever the first answer.
const checklist = ({ checklist }) => JSON.stringify({ schemaVersion: '1.2.0', id: 'https://example.org/workflows/checklist/1', provides: checklist,
  requires: { reviewer: slot('reviewRequirement') }, start: 'review', steps: {
    review: { call: 'reviewer', input: { from: '/input/requirements' }, map: { item: port('reviewRequirement').input, join: 'collect', maxConcurrency: 2 },
      success: 'done', error: 'failed' },
    done: { return: { object: { findings: { from: '/steps/review/output' } } } },
    failed: { fail: 'unresolved', payload: { value: { reason: 'incomplete' } } } } })
const requirement = () => JSON.stringify({ schemaVersion: '1.1.0', id: 'https://example.org/workflows/requirement/1', provides: port('reviewRequirement'),
  requires: { publisher: slot('assembleReport') }, start: 'route', steps: {
    route: { decide: { from: '/input/urgent' }, then: 'look', else: 'found' },
    look: { call: 'publisher', input: assembly, success: 'found', error: 'failed' },
    found: { return: { value: { kind: 'reviewed' } } },
    failed: { fail: 'unresolved', payload: { value: { reason: 'no report' } } } } })
const twice = () => JSON.stringify({ schemaVersion: '1.2.0', id: 'https://example.org/workflows/twice/1', provides: port('reviewRequirement'),
  requires: { publisher: slot('assembleReport') }, start: 'first', steps: {
    first: { call: 'publisher', input: assembly, success: 'second', error: 'second', fault: 'second' },
    second: { call: 'publisher', input: assembly, success: 'found', error: 'failed', fault: 'failed' },
    found: { return: { value: { kind: 'reviewed' } } },
    failed: { fail: 'unresolved', payload: { value: { reason: 'no report' } } } } })
const tree = { 'checklist.json': checklist, 'requirement.json': requirement }
const under = (child, urgent, answers = { look: { ok: { pages: 1 } } }) => (item, script) => {
  Object.assign(script, { workflow: 'checklist.json', workflows: [child] })
  Object.assign(item, { input: { title: 'list', requirements: urgent.map(urgent => ({ urgent })) }, answers: { review: { answers } },
    expect: { status: 'returned', step: 'done' } })
}
const report = { ok: { pages: 1 }, errors: { unresolved: { reason: 'unclear' } } }
// A review of 1.1.0, which cannot provide an operation with a business key.
const old = ({ provides }) => JSON.stringify({ schemaVersion: '1.1.0', id: 'https://example.org/workflows/old-review/1', provides,
  requires: {}, start: 'done', steps: { done: { return: { value: { reviewer: 'nobody' } } } } })
// A review that provides the port with other permissions.
const other = ({ provides }) => JSON.stringify({ schemaVersion: '1.2.0', id: 'https://example.org/workflows/other-review/1',
  provides: { ...provides, permissions: [] }, requires: {}, start: 'done', steps: { done: { return: { value: { reviewer: 'nobody' } } } } })

// Write the answers of the called workflow beside its step.
const flat = item => {
  Object.assign(item.answers, item.answers.review.answers)
  delete item.answers.review
}
const receipt = { key: 'A1', status: 'completed', output: { receipt: 'R1' } }
// The turns after which a report of `unknown` has left the charge open.
const UNCERTAIN_TURNS = 2
const changed = {
  // ---- A workflow answers a call
  'answers for the leaves only, without the workflow': ['orders-tree', 0, (item, script) => {
    flat(item)
    delete script.workflows
  }],
  'answers of the called workflow beside its step': ['orders-tree', 0, item => flat(item)],
  'answers under the step, without the workflow': ['orders-tree', 0, (item, script) => { delete script.workflows }],
  'step of the called workflow without an answer': ['orders-tree', 0, item => { delete item.answers.review.answers.ask }],
  'answer inside the called workflow that its contract forbids': ['orders-tree', 0, item => { item.answers.review.answers.notify = { ok: 7 } }],
  'answers under a step that no workflow answers': ['orders-tree', 0, item => { item.answers.charge = { answers: {} } }],
  'answer for the step that the workflow never gives': ['orders-tree', 4, item => { item.answers.review = { ok: { reviewer: 'nobody' } } }],
  'answer for the step, when the whole tree is required': ['orders-tree', 4, item => { item.answers.review = { ok: { reviewer: 'nobody' } } },
    undefined, { whole: true }],
  'answers under the step, when the whole tree is required': ['orders-tree', 0, () => {}, undefined, { whole: true }],
  // ---- An answer that nothing took
  'answer for a step that does not exist': ['orders-tree', 0, item => { item.answers.ship = { ok: {} } }],
  'answer that no call took': ['orders-tree', 1, item => { item.answers.charge = { ok: { receipt: 'R1' } } }],
  'answer for a step that takes none': ['orders-tree', 5, item => { item.answers.compare = { ok: {} } }],
  'answer for an item that does not exist': ['advanced', 0, item => { item.answers['review/2'] = { ok: { finding: 'third' } } }],
  'answer for the step beside one for each item': ['advanced', 0, item => { item.answers.review = { ok: { finding: 'any' } } }],
  'answers under a step that the run never reaches': ['orders-tree', 5, item => {
    item.answers.review = { answers: { notify: { ok: { ticket: 'T1' } }, call: { ok: {} } } }
  }],
  'answers inside the called workflow that nothing took': ['orders-tree', 3, item => {
    Object.assign(item.answers.review.answers, { ask: { signal: { kind: 'approved' } }, call: { ok: {} } })
  }],
  'every kind of problem in one case': ['orders-tree', 4, item => {
    Object.assign(item.answers, { ship: { ok: {} }, pack: { ok: {} }, compare: { ok: {} } })
    item.expect.step = 'declined'
  }, undefined, { whole: true }],
  'order of the calls inside the called workflow': ['orders-tree', 0, item => { item.answers.review.order = ['ask', 'notify'] }],
  'the same workflow listed twice': ['orders-tree', 0, (item, script) => { script.workflows.push('../orders/./review.yaml') }],
  'listed workflow that nothing calls': ['order-review', 0, (item, script) => { script.workflows = ['../orders/workflow.yaml'] }],
  'listed workflow that calls itself': ['orders-tree', 0, (item, script) => { script.workflows = ['self.json'] }, { 'self.json': self }],
  'listed workflow that provides the operation with other permissions': ['orders-tree', 0,
    (item, script) => { script.workflows = ['other.json'] }, { 'other.json': other }],
  'chain of 8 workflows': ['advanced', 0, chained(8), chain(8)],
  'chain of 9 workflows': ['advanced', 0, chained(9), chain(9)],
  // ---- Workflows of several versions
  '1.1.0 workflow that answers the calls of a 1.2.0 workflow, with the answers under the step for every item': ['advanced', 0,
    under('requirement.json', [true, false]), tree],
  'answers under the step that no item takes': ['advanced', 0, under('requirement.json', [false, false]), tree],
  // ---- Tables with the same content, and names in `order`
  // One object stands at both places here, as an alias in a file would give
  // it. They are two tables all the same.
  'two tables with the same content, of which the second takes nothing': ['advanced', 0, (item, script) => {
    under('requirement.json', [true, false])(item, script)
    const same = { look: { ok: { pages: 1 } } }
    item.answers = { 'review/0': { answers: same }, 'review/1': { answers: same } }
  }, tree],
  'names in order that no call has': ['orders-tree', 0, item => {
    item.order = ['charge', 'ship']
    item.answers.review.order = ['ask', 'review', 'notify']
  }],
  // ---- A script or an answer of the wrong form
  'answer in two forms': ['orders-tree', 0, item => { item.answers.charge = { ok: { receipt: 'R1' }, fault: {} } }],
  'listed workflow that does not compile': ['orders-tree', 0, (item, script) => { script.workflows = ['old.json'] }, { 'old.json': old }],
  'error that the contract does not declare': ['orders-tree', 0, item => { item.answers.charge = { error: { code: 'closed', value: {} } } }],
  'timeout for a call': ['coffee-payment', 0, item => { item.answers.validatePayment = { signal: { kind: 'timeout' } } }],
  'decision for a wait': ['advanced', 1, item => { item.answers.response = { signal: { kind: 'approved' } } }],
  'reply for an approval': ['order-review', 0, item => { item.answers.ask = { signal: { kind: 'reply', value: {} } } }],
  // ---- The turns of a run
  'run that takes as many turns as it may': ['orders-tree', 5, () => {}, undefined, { turns: 2 }],
  'run that needs one more turn': ['orders-tree', 5, () => {}, undefined, { turns: 1 }],
  'called workflow that takes as many turns as it may': ['orders-tree', 0, () => {}, undefined, { turns: 4 }],
  'called workflow that needs one more turn': ['orders-tree', 0, () => {}, undefined, { turns: 3 }],
  // At the limit a run is over the limit before its next call is asked for
  // an answer, and it is uncertain before it is over the limit.
  'call without an answer at the limit': ['orders-tree', 5, item => { delete item.answers.charge }, undefined, { turns: 1 }],
  'call without an answer before the limit is reached': ['orders-tree', 5, item => { delete item.answers.charge }, undefined, { turns: 2 }],
  'report that cannot tell, at the limit': ['orders-unusable', 0,
    item => { item.answers.charge.report = { key: 'A1', status: 'unknown' } }, undefined, { turns: UNCERTAIN_TURNS }],
  'report that cannot tell, one turn before': ['orders-unusable', 0,
    item => { item.answers.charge.report = { key: 'A1', status: 'unknown' } }, undefined, { turns: UNCERTAIN_TURNS - 1 }],
  // ---- An answer that cannot be used
  'answer that fits, given as unusable': ['orders-unusable', 0, item => { item.answers.charge.unusable = { ok: { receipt: 'R1' } } }],
  'declared error that fits, given as unusable': ['orders-unusable', 1, item => {
    item.answers.charge.unusable = { error: { code: 'declined', value: { reason: 'no funds' } } }
  }],
  'write with a status operation without a report': ['orders-unusable', 0, item => { delete item.answers.charge.report }],
  'report for a write without a status operation': ['orders-unusable', 3, item => { item.answers.review.report = receipt }],
  'report for another key': ['orders-unusable', 0, item => { item.answers.charge.report = { ...receipt, key: 'A2' } }],
  'report that cannot tell': ['orders-unusable', 0, item => { item.answers.charge.report = { key: 'A1', status: 'unknown' } }],
  'unusable answer in a 1.0.0 workflow': ['coffee-payment', 0, item => { item.answers.validatePayment = { unusable: { ok: 7 } } }],
  'unusable answer in a 1.1.0 workflow': ['advanced', 0, item => { item.answers['review/0'] = { unusable: { ok: 7 } } }],
  'unusable answer for an approval': ['order-review', 0, item => { item.answers.ask = { unusable: { ok: 7 } } }]
}
// The explorer needs the workflow or a sample for the step, and a sample
// for each call inside the workflow.
// Script files that are more than plain data, as they are written. Each is
// refused with the code, the line and the column.
const plain = `schemaVersion: 1.0.0
workflow: ../orders/workflow.yaml
dependencies: ../orders
cases:
  - name: a small order needs no review
    input: { order: A1, amount: 100 }
    answers:
      charge: { ok: { receipt: R1 } }
    expect: { status: returned, step: placed }
`
const texts = {
  'anchor and alias': plain.replace('charge: {', 'charge: &same {').replace('placed }', 'placed, value: *same }'),
  'anchor that nothing uses': plain.replace('charge: {', 'charge: &same {'),
  'tag': plain.replace('amount: 100', 'amount: !!int 100'),
  'YAML 1.1': '%YAML 1.1\n---\n' + plain,
  'key that is a number': plain.replace('amount: 100 }', 'amount: 100, 7: x }'),
  'key with an anchor': plain.replace('  charge:', '  &step charge:'),
  'number that is no number': plain.replace('amount: 100', 'amount: .nan'),
  'number that is not finite': plain.replace('amount: 100', 'amount: 1e400'),
  'whole number that a double does not hold': plain.replace('amount: 100', 'amount: 9007199254740993'),
  'key written twice': plain.replace('dependencies:', 'workflow: other.yaml\ndependencies:')
}

const explored = {
  'samples for the leaves only, without the workflow': script => { delete script.workflows },
  'call inside the workflow without a sample': script => { delete script.samples.review.samples },
  'sample for the step that wins over the workflow': script => { script.samples.review = { ok: { reviewer: 'alice' }, errors: { rejected: { reason: 'no' }, expired: { reason: 'late' } } } },
  'declared error without a sample': script => { delete script.samples.charge.errors }
}
// Reports over the checklist: the script, its workflows and the limits.
const sampled = (child, requirements, samples) => ({ schemaVersion: '1.0.0', workflow: 'checklist.json', dependencies: '../plans', workflows: [child],
  cases: [{ name: 'input', input: { title: 'list', requirements }, answers: {}, expect: { status: 'returned' } }], samples: { review: { samples } } })
const reports = {
  'report of a 1.1.0 workflow under a 1.2.0 workflow': [sampled('requirement.json', [{ urgent: true }, { urgent: false }], { look: report }), tree],
  'value that is absent inside the called workflow': [sampled('requirement.json', [{}], { look: report }), tree],
  'called workflow that reaches no ending within the turns': [sampled('twice.json', [{}], { first: report, second: report }),
    { 'checklist.json': checklist, 'twice.json': twice }, { turns: 2 }]
}

export function vectors() {
  const provides = prepareScript(read('order-review'), directory).bundle.plan.provides
  const checklist = prepareScript(read('advanced'), directory).bundle.plan.provides
  const written = files => files && Object.fromEntries(Object.entries(files).map(([path, make]) => [path, make({ provides, checklist })]))
  return {
    scripts: Object.fromEntries(names.map(name => [name, results(read(name))])),
    changed: [...Object.entries(changed).map(([name, [example, index, change, files, options]]) => {
      const script = one(example, index, change)
      const texts = written(files)
      return { name, script, ...(texts && { files: texts }), ...options, ...results(script, texts, false, options) }
    }), ...Object.entries(explored).map(([name, change]) => {
      const script = read('orders-tree')
      change(script)
      return { name, script, ...results(script, {}, true) }
    }), ...Object.entries(reports).map(([name, [script, files, options]]) =>
      ({ name, script, files: written(files), ...options, ...results(script, written(files), true, options) }))],
    texts: Object.entries(texts).map(([name, text]) => {
      try {
        parseScript(text)
      } catch ({ message }) {
        return { name, text, error: message.startsWith('INVALID_SCRIPT ') ? 'INVALID_SCRIPT' : message }
      }
      throw Error(name + ' was accepted')
    })
  }
}

if (import.meta.main)
  writeFileSync(new URL('../conformance/scripts.json', import.meta.url), JSON.stringify(vectors(), null, 2) + '\n')
