// Vectors for docs/testing.md: what every example script gives, and scripts
// that go wrong. node tools/scripts-example.mjs writes them with the results.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { parseDocument } from 'yaml'
import { explore, scriptInputs } from './explore.mjs'
import { prepareScript } from './script.mjs'
import { runCases } from './test-workflow.mjs'

const directory = new URL('../examples/scripts/', import.meta.url)
const names = readdirSync(directory).filter(file => file.endsWith('.yaml')).map(file => file.replace('.yaml', '')).sort()
const read = name => parseDocument(readFileSync(new URL(name + '.yaml', directory), 'utf8')).toJS()

// The cases and, if the script has samples, the report of the explorer.
// `files` holds workflows that are not examples, by their path in the script.
// A script that is changed to show the explorer gives the report alone.
// `options` are those of the test command.
export function results(script, files = {}, reportOnly = false, options) {
  let workflow
  try {
    workflow = prepareScript(script, directory, path => files[path] ?? readFileSync(new URL(path, directory), 'utf8'))
  } catch ({ message }) {
    return { error: message }
  }
  const cases = reportOnly ? undefined : runCases(workflow, options).map(({ name, problems, stubbed, status, step, value }) =>
    ({ name, problems, stubbed, ...(status && { status, step, ...(value !== undefined && { value }) }) }))
  if (!script.samples) return { cases }
  try {
    return { ...(cases && { cases }), explore: explore(workflow, scriptInputs(workflow)) }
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

// Write the answers of the called workflow beside its step.
const flat = item => {
  Object.assign(item.answers, item.answers.review.answers)
  delete item.answers.review
}
const receipt = { key: 'A1', status: 'completed', output: { receipt: 'R1' } }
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
const explored = {
  'samples for the leaves only, without the workflow': script => { delete script.workflows },
  'call inside the workflow without a sample': script => { delete script.samples.review.samples },
  'sample for the step that wins over the workflow': script => { script.samples.review = { ok: { reviewer: 'alice' }, errors: { rejected: { reason: 'no' }, expired: { reason: 'late' } } } }
}

export function vectors() {
  const provides = prepareScript(read('order-review'), directory).bundle.plan.provides
  return {
    scripts: Object.fromEntries(names.map(name => [name, results(read(name))])),
    changed: [...Object.entries(changed).map(([name, [example, index, change, files, options]]) => {
      const script = one(example, index, change)
      const texts = files && Object.fromEntries(Object.entries(files).map(([path, make]) => [path, make({ provides })]))
      return { name, script, ...(texts && { files: texts }), ...options, ...results(script, texts, false, options) }
    }), ...Object.entries(explored).map(([name, change]) => {
      const script = read('orders-tree')
      change(script)
      return { name, script, ...results(script, {}, true) }
    })]
  }
}

if (import.meta.main)
  writeFileSync(new URL('../conformance/scripts.json', import.meta.url), JSON.stringify(vectors(), null, 2) + '\n')
