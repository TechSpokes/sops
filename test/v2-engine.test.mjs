// What the pages in docs/v2 say an engine does, run on small documents: the
// cases of conformance/v2, changed in memory where a test needs it.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as onboarding from '../examples/v2/onboarding/implementations.mjs'
import * as refund from '../examples/v2/refund/implementations.mjs'
import * as sync from '../examples/v2/sync/implementations.mjs'
import { readSystem } from '../tools/v2/read.mjs'
import { createEngine } from '../tools/v2/run.mjs'
import { createSchemas } from '../tools/v2/schemas.mjs'

const path = relative => fileURLToPath(new URL(`../${relative}`, import.meta.url))
const office = name => readSystem(path(`conformance/v2/cases/${name}.yaml`))
const example = name => readSystem(path(`examples/v2/${name}/sops.yaml`))
const answer = 'org.example.answer-letter'
const steps = system => system.procedures.get(answer).steps
const code = {
  [`${answer}.start`]: ({ letter }) => ({ answer: `Dear ${letter.from}` }),
  'org.example.file-letter.start': () => ({ reference: 'R-1' })
}
const letter = { authority: 'sender', parameters: { letter: { from: 'Ada', text: 'Hello' } } }

test('a step writes the members it names, from an operation and from a called procedure', async () => {
  const { data } = await createEngine(office('valid'), { implementations: code }).start(answer, letter)
  assert.deepEqual(data, { answer: 'Dear Ada', reference: 'R-1' })
})

test('a member that does not come back is not written, and what is at the place stays', async () => {
  const system = office('valid')
  steps(system).file.redirects = ['again']
  steps(system).again = { reads: { letter: '/parameters/letter' }, writes: { answer: '/data/answer', note: '/data/note' }, redirects: ['end'], operation: { definition: 'Returns a note.' } }
  const engine = createEngine(system, { implementations: { ...code, [`${answer}.again`]: () => ({ note: 'Filed.' }) } })
  assert.deepEqual((await engine.start(answer, letter)).data, { answer: 'Dear Ada', reference: 'R-1', note: 'Filed.' })
})

test('a step with no work moves values', async () => {
  const system = office('valid')
  steps(system).file = { reads: { answer: '/data/answer' }, writes: { answer: '/data/note' }, redirects: ['end'] }
  const { data } = await createEngine(system, { implementations: code }).start(answer, letter)
  assert.deepEqual(data, { answer: 'Dear Ada', note: 'Dear Ada' })
})

test('at `end` the whole context is checked', async () => {
  const system = office('valid')
  Object.assign(steps(system).start, { writes: { answer: '/data/note' }, redirects: ['end'] })
  const { error } = await createEngine(system, { implementations: code }).start(answer, letter)
  assert.deepEqual(error, { type: 'output', title: 'The context does not match its schema', instance: `${answer}.end`, errors: [{ pointer: '#/data', detail: 'answer is missing' }] })
})

test('what comes back to a step that routes is one of its landing points', async () => {
  const system = office('misplaced-key-routing-writes')
  steps(system).sort.writes = { route: '/data/route' }
  const run = sort => createEngine(system, { implementations: { ...code, [`${answer}.sort`]: () => sort } }).start(answer, letter)
  assert.deepEqual((await run('end')).data, { answer: 'Dear Ada', route: 'end' })
  assert.deepEqual((await run('file')).data, { answer: 'Dear Ada', route: 'file', reference: 'R-1' })
  const { error } = await run('shred')
  assert.equal(error.type, 'output')
  assert.deepEqual(error.errors, [{ pointer: '#', detail: 'came back: "shred". Allowed: file, end' }])
})

test('each: every item is checked before the first call, and the results keep the order of the items', async () => {
  const system = office('valid')
  delete system.procedures.get(answer).context
  Object.assign(steps(system).start, { reads: { letter: '/parameters/letters' }, each: '/parameters/letters', concurrency: 0, writes: { answer: '/data/answers' }, redirects: ['end'] })
  let asked = 0
  const slow = async ({ letter }) => {
    asked++
    if (letter.from === 'Ada') await new Promise(resolve => setTimeout(resolve, 5))
    return { answer: `Dear ${letter.from}` }
  }
  const engine = createEngine(system, { implementations: { [`${answer}.start`]: slow } })
  const wrong = await engine.start(answer, { authority: 'sender', parameters: { letters: [{ from: 'Ada', text: 'Hello' }, { from: 'Bo' }, { text: 1 }] } })
  assert.equal(wrong.error.type, 'input')
  assert.deepEqual(wrong.error.errors, [
    { pointer: '#/1/letter', detail: 'text is missing' },
    { pointer: '#/2/letter', detail: 'from is missing' },
    { pointer: '#/2/letter/text', detail: 'must be string' }
  ])
  assert.equal(asked, 0)
  const right = await engine.start(answer, { authority: 'sender', parameters: { letters: [{ from: 'Ada', text: 'Hello' }, { from: 'Bo', text: 'Hi' }] } })
  assert.deepEqual(right.data, { answers: ['Dear Ada', 'Dear Bo'] })
})

test('several procedures: two that return the same member is an error', async () => {
  const system = office('valid')
  steps(system).file.calls = ['org.example.file-letter', 'org.example.file-letter']
  const { error } = await createEngine(system, { implementations: code }).start(answer, letter)
  assert.equal(error.type, 'output')
  assert.deepEqual(error.errors, [{ pointer: '#/reference', detail: 'returned again by org.example.file-letter' }])
})

test('several procedures: one that returns an error sends the step to its error exit, and the others are not undone', async () => {
  const world = onboarding.createWorld()
  const implementations = { ...onboarding.implementations(world), 'org.example.prepare-laptop.start': () => { throw new Error('no laptop is left') } }
  const engine = createEngine(example('onboarding'), { implementations })
  const { error } = await engine.start('org.example.onboard-employee', { authority: 'hiring manager', parameters: { employee: { name: 'Ada Park', 'first-day': '2030-02-11' } } })
  assert.deepEqual(error, { type: 'work', title: 'The operation failed', instance: 'org.example.prepare-laptop.start', errors: [{ pointer: '#', detail: 'no laptop is left' }] })
  assert.deepEqual(engine.kept['org.example.company.it'].accounts, { 'ada.park': 'Ada Park' })
})

test('a name in `stores` that does not come back leaves the kept thing as it is', async () => {
  const world = sync.createWorld()
  const first = createEngine(example('sync'), { implementations: sync.implementations(world) })
  await first.start('org.example.sync-customers', { authority: 'nightly schedule' })
  world.now = '2030-01-03T02:00:00Z'
  const silent = { ...sync.implementations(world), 'org.example.sync-customers.mark': () => ({ returns: {}, stores: {} }) }
  const second = createEngine(example('sync'), { implementations: silent, kept: first.kept })
  assert.equal((await second.start('org.example.sync-customers', { authority: 'nightly schedule' })).data.started, '2030-01-03T02:00:00Z')
  assert.deepEqual(second.kept['org.example.sync.job'], { 'last-sync': '2030-01-02T02:00:00Z' })
})

test('an error in a triggered procedure reaches nobody, and the log tells it', async () => {
  const world = refund.createWorld()
  const implementations = { ...refund.implementations(world), 'org.example.send-message.start': () => { throw new Error('the mail is down') } }
  const engine = createEngine(example('refund'), { implementations, kept: refund.given() })
  const result = await engine.start('org.example.handle-refund', { authority: 'customer', parameters: { request: { customer: 'ada@example.org', order: 'A-1', reason: 'It arrived broken' } } })
  assert.equal(result.error, undefined)
  assert.equal(await engine.settle(), 1)
  const failed = engine.log.filter(entry => entry.status.code === 'error').map(entry => entry.name)
  assert.deepEqual(failed, ['org.example.send-message', 'org.example.send-message.start'])
  assert.equal(new Set(engine.log.map(entry => entry.trace_id)).size, 1)
})

test('the host answers what the root depends on, with the authority of the run', async () => {
  const system = office('root-depends')
  const heard = []
  const outside = { 'org.example.file-letter': (data, { authority }) => { heard.push([data, authority]); return { reference: 'R-9' } } }
  const given = await createEngine(system, { implementations: code, outside }).start(answer, letter)
  assert.deepEqual(given.data, { answer: 'Dear Ada', reference: 'R-9' })
  assert.deepEqual(heard, [[{ answer: 'Dear Ada' }, 'sender']])
  const missing = await createEngine(system, { implementations: code }).start(answer, letter)
  assert.equal(missing.error.title, 'org.example.file-letter is unresolved in this root, and nothing was given for it')
})

test('a trigger of the root is unheard, unless the host listens', async () => {
  const system = office('root-depends')
  const root = system.root
  root.triggers = root.depends
  delete root.depends
  root.units[0].triggers = root.units[0].depends
  delete root.units[0].depends
  steps(system).file = { reads: { answer: '/data/answer' }, redirects: ['end'], triggers: 'org.example.file-letter' }
  const quiet = createEngine(system, { implementations: code })
  assert.deepEqual((await quiet.start(answer, letter)).data, { answer: 'Dear Ada' })
  assert.equal(await quiet.settle(), 1)
  const heard = []
  const listening = createEngine(system, { implementations: code, outside: { 'org.example.file-letter': data => { heard.push(data) } } })
  await listening.start(answer, letter)
  await listening.settle()
  assert.deepEqual(heard, [{ answer: 'Dear Ada' }])
})

// One procedure of the office, with a unit that keeps a number. No context schema: any place can be used.
const counting = (start, more = {}) => {
  const system = office('valid')
  delete system.procedures.get(answer).context
  Object.assign(system.procedures.get(answer), { steps: { start, ...more, end: {}, error: {} } })
  system.root.components = { schemas: { Number: { type: 'integer' } } }
  return system
}
// The document was changed in memory, and its schemas are read from the file. So they are given here.
const schemasOf = system => createSchemas({ [system.file]: system.root })
const keeps = { number: { $ref: '#/components/schemas/Number' } }
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const numbers = (...list) => ({ authority: 'sender', parameters: { numbers: list } })

test('an object that is missing on the way to a place is created, and null is a value', async () => {
  const system = counting({ reads: { number: '/parameters/number' }, writes: { number: '/data/first/second' }, redirects: ['end'] })
  const { data } = await createEngine(system).start(answer, { authority: 'sender', parameters: { number: null } })
  assert.deepEqual(data, { first: { second: null } })
})

test('each: a member that did not come back is null, an empty list asks nothing, and a place without a list is an error', async () => {
  const system = counting({ reads: { number: '/parameters/numbers' }, each: '/parameters/numbers', writes: { half: '/data/halves' }, redirects: ['end'], operation: {} })
  let asked = 0
  const engine = createEngine(system, { implementations: { [`${answer}.start`]: ({ number }) => { asked++; return number % 2 ? {} : { half: number / 2 } } } })
  assert.deepEqual((await engine.start(answer, numbers(2, 3, 4))).data, { halves: [1, null, 2] })
  assert.equal(asked, 3)
  assert.deepEqual((await engine.start(answer, numbers())).data, { halves: [] })
  assert.equal(asked, 3)
  assert.equal((await engine.start(answer, { authority: 'sender', parameters: {} })).error.type, 'input')
})

test('each: after one call has failed or the limit has passed, no further call is started', async () => {
  const step = { reads: { number: '/parameters/numbers' }, each: '/parameters/numbers', concurrency: 2, redirects: ['end'], operation: {} }
  const run = async (more, host, work) => {
    const asked = []
    const engine = createEngine(counting({ ...step, ...more }), { ...host, implementations: { [`${answer}.start`]: async ({ number }) => { asked.push(number); return work(number) } } })
    const { error } = await engine.start(answer, numbers(1, 2, 3, 4, 5, 6))
    await pause(30)
    return { asked, type: error.type }
  }
  assert.deepEqual(await run({}, {}, async number => { await pause(number); if (number === 1) throw new Error('refused') }), { asked: [1, 2], type: 'work' })
  assert.deepEqual(await run({ within: 'PT1S' }, { timer: () => pause(5) }, () => pause(15)), { asked: [1, 2], type: 'time' })
})

test('several procedures: after one has returned an error, no other is started', async () => {
  const system = counting({ redirects: ['end'], calls: ['org.example.file-letter', 'org.example.file-letter'] })
  delete system.procedures.get('org.example.file-letter').context
  delete system.procedures.get('org.example.file-letter').steps.start.passes
  let asked = 0
  const engine = createEngine(system, { implementations: { 'org.example.file-letter.start': () => { asked++; throw new Error('the archive is closed') } } })
  const { error } = await engine.start(answer, letter)
  assert.equal(error.instance, 'org.example.file-letter.start')
  assert.equal(asked, 1)
})

test('nothing is kept from an answer that comes after the limit, and the next operation that stores does not wait for it', async () => {
  const system = counting(
    { within: 'PT1S', redirects: ['end'], error: 'next', operation: { stores: keeps } },
    { next: { redirects: ['end'], operation: { stores: keeps } } }
  )
  const run = async first => {
    const engine = createEngine(system, { timer: () => pause(5), implementations: { [`${answer}.start`]: first, [`${answer}.next`]: () => ({ returns: {}, stores: {} }) } })
    const { context } = await engine.start(answer, numbers())
    await pause(30)
    return { errors: context.meta.errors.map(error => error.type), kept: engine.kept['org.example.office.clerk'] }
  }
  assert.deepEqual(await run(async () => { await pause(15); return { returns: {}, stores: { number: 1 } } }), { errors: ['time'], kept: {} })
  assert.deepEqual(await run(() => new Promise(() => {})), { errors: ['time'], kept: {} })
})

test('an error of a called procedure is added to the errors of the caller as it is', async () => {
  const system = office('valid')
  Object.assign(steps(system).file, { error: 'end' })
  const { context } = await createEngine(system, { implementations: { ...code, 'org.example.file-letter.start': () => { throw new Error('the archive is closed') } } }).start(answer, letter)
  assert.deepEqual(context.meta.errors.map(error => [error.type, error.instance]), [['work', 'org.example.file-letter.start']])
})

test('an answer is taken whole or not at all: nothing is kept when what it returns is refused, or when it stores a name the operation does not have', async () => {
  const run = async (more, answered) => {
    const system = counting({ redirects: ['end'], ...more, operation: { stores: keeps } })
    system.root.components.schemas.Answer = { type: 'object', required: ['reference'] }
    const engine = createEngine(system, { schemas: schemasOf(system), implementations: { [`${answer}.start`]: () => answered } })
    const { error } = await engine.start(answer, numbers())
    return { pointers: error?.errors.map(one => one.pointer), kept: engine.kept['org.example.office.clerk'] }
  }
  const expects = { $ref: '#/components/schemas/Answer' }
  assert.deepEqual(await run({ expects }, { returns: { reference: 'R-1' }, stores: { number: 1 } }), { pointers: undefined, kept: { number: 1 } })
  assert.deepEqual(await run({ expects }, { returns: {}, stores: { number: 1 } }), { pointers: ['#'], kept: {} })
  assert.deepEqual(await run({ redirects: ['end', 'error'] }, { returns: 'nowhere', stores: { number: 1 } }), { pointers: ['#'], kept: {} })
  assert.deepEqual(await run({}, { returns: {}, stores: { number: 1, note: 'x' } }), { pointers: ['#/stores/note'], kept: {} })
})

test('`receives` and `returns` of an operation are checked too, and one thing that is wrong is told once', async () => {
  const number = { $ref: '#/components/schemas/Given' }
  const run = async (step, given, answered) => {
    const system = counting({ reads: { number: '/parameters/number' }, redirects: ['end'], ...step })
    system.root.components.schemas.Given = { type: 'object', properties: { number: { type: 'integer' } } }
    const engine = createEngine(system, { schemas: schemasOf(system), implementations: { [`${answer}.start`]: () => answered } })
    const { error } = await engine.start(answer, { authority: 'sender', parameters: { number: given } })
    return error && [error.type, error.errors.map(one => one.pointer)]
  }
  const operation = { receives: number, returns: number }
  assert.equal(await run({ operation }, 1, { number: 1 }), undefined)
  assert.deepEqual(await run({ operation }, 'one', {}), ['input', ['#/number']])
  assert.deepEqual(await run({ operation }, 1, { number: 'one' }), ['output', ['#/number']])
  assert.deepEqual(await run({ operation, passes: number }, 'one', {}), ['input', ['#/number']])
})

test('a place that can hold no such member is an error of the step', async () => {
  const system = counting(
    { reads: { one: '/parameters/one' }, writes: { one: '/data/one' }, redirects: ['next'] },
    { next: { reads: { one: '/parameters/one' }, writes: { one: '/data/one/two' }, redirects: ['end'] } }
  )
  const { error } = await createEngine(system).start(answer, { authority: 'sender', parameters: { one: 'text' } })
  assert.deepEqual([error.type, error.instance, error.errors[0].pointer], ['output', `${answer}.next`, '#/data/one/two'])
})

test('a procedure that goes to `error` with no error in the context returns one', async () => {
  const { error } = await createEngine(counting({ redirects: ['error'] })).start(answer, numbers())
  assert.deepEqual([error.type, error.instance], ['work', `${answer}.error`])
})
