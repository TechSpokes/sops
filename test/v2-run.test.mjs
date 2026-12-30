import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import Ajv2020 from 'ajv/dist/2020.js'
import * as coffee from '../examples/v2/coffee-shop/implementations.mjs'
import * as onboarding from '../examples/v2/onboarding/implementations.mjs'
import * as refund from '../examples/v2/refund/implementations.mjs'
import * as sync from '../examples/v2/sync/implementations.mjs'
import { check } from '../tools/v2/check.mjs'
import { indexSystem, readSystem } from '../tools/v2/read.mjs'
import { createEngine } from '../tools/v2/run.mjs'

const path = relative => fileURLToPath(new URL(`../${relative}`, import.meta.url))
const example = name => readSystem(path(`examples/v2/${name}/sops.yaml`))
const moment = () => new Promise(resolve => setTimeout(resolve, 5))

// A timer the test holds: a limit passes when the test says so.
const limits = () => {
  const waiting = []
  return {
    timer: () => new Promise(resolve => waiting.push(resolve)),
    pass: () => waiting.splice(0).forEach(resolve => resolve())
  }
}

// ---------------------------------------------------------------- coffee shop

const shop = example('coffee-shop')
const drink = (name, kind = 'latte', card = 'valid') => ({ authority: name, parameters: { order: { drink: kind, size: 'medium', name }, card } })
const open = (changed = {}) => createEngine(shop, { implementations: { ...coffee.implementations, ...changed }, kept: coffee.given() })
const waiting = async engine => (await engine.start('coffee.list-drinks', { authority: 'owner' })).data.drinks

test('coffee shop: an order is taken, made, called and collected', async () => {
  const engine = open()
  const { data } = await engine.start('coffee.order-drink', drink('Ada'))
  assert.deepEqual(data, { payment: 'paid', receipt: { number: 1, drink: 'latte', size: 'medium', name: 'Ada', price: 350 } })
  // The barista was triggered: the customer has the receipt before the drink is made.
  assert.equal(engine.kept['coffee.shop.customer'].receipts.length, 1)
  assert.deepEqual(await waiting(engine), [])
  assert.equal(await engine.settle(), 4)
  assert.deepEqual(await waiting(engine), [])
  assert.deepEqual(engine.kept['coffee.shop.customer'].receipts, [])
  assert.equal(engine.kept['coffee.shop.register'].orders.length, 1)
  assert.equal(engine.log.filter(entry => entry.status.code !== 'ok').length, 0)
})

test('coffee shop: a refused card is an outcome, not an error', async () => {
  const engine = open()
  const result = await engine.start('coffee.order-drink', drink('Bo', 'tea', 'expired'))
  assert.deepEqual(result.data, { payment: 'refused' })
  assert.equal(await engine.settle(), 0)
  assert.equal(engine.kept['coffee.shop.register'].orders, undefined)
})

test('coffee shop: two orders at the same moment get two numbers', async () => {
  const slow = async (data, kept) => { await moment(); return coffee.implementations['coffee.record-order.start'](data, kept) }
  const engine = open({ 'coffee.record-order.start': slow })
  const [first, second] = await Promise.all([engine.start('coffee.order-drink', drink('Cy')), engine.start('coffee.order-drink', drink('Di', 'tea'))])
  assert.deepEqual([first.data.receipt.number, second.data.receipt.number], [1, 2])
  assert.equal(engine.kept['coffee.shop.register'].orders.length, 2)
})

test('coffee shop: a drink nobody collects waits at the counter, across runs', async () => {
  const engine = open()
  await engine.start('coffee.order-drink', drink('Eve'))
  engine.kept['coffee.shop.customer'].receipts = [] // the customer left
  await engine.settle()
  assert.deepEqual((await waiting(engine)).map(one => one.name), ['Eve'])
})

test('coffee shop: a request the schema refuses lists every field that is wrong', async () => {
  const { error } = await open().start('coffee.order-drink', { authority: 'Flo', parameters: { order: { drink: 'latte', size: 'huge' } } })
  assert.equal(error.type, 'input')
  assert.equal(error.instance, 'coffee.order-drink')
  assert.deepEqual(error.errors, [
    { pointer: '#/parameters', detail: 'card is missing' },
    { pointer: '#/parameters/order', detail: 'name is missing' },
    { pointer: '#/parameters/order/size', detail: 'must be one of small, medium, large' }
  ])
})

test('coffee shop: what an operation stores must match its schema, and nothing is kept when it does not', async () => {
  const engine = open({ 'coffee.record-order.start': () => ({ returns: { number: 1 }, stores: { orders: [{ number: 'one' }] } }) })
  const { error } = await engine.start('coffee.order-drink', drink('Gus'))
  assert.equal(error.type, 'output')
  assert.equal(error.instance, 'coffee.record-order.start')
  assert.equal(engine.kept['coffee.shop.register'].orders, undefined)
})

test('coffee shop: the root is asked only for what it provides', async () => {
  await assert.rejects(open().start('coffee.take-payment', { authority: 'x' }), /^Error: NOT_PROVIDED /)
})

// --------------------------------------------------------------------- refund

const support = example('refund')
const refundRun = async (order, reason, set = () => {}, pass = 0) => {
  const world = refund.createWorld()
  set(world)
  const limit = limits()
  const engine = createEngine(support, { implementations: refund.implementations(world), kept: refund.given(), timer: limit.timer })
  const pending = engine.start('org.example.handle-refund', { authority: 'customer', parameters: { request: { customer: 'ada@example.org', order, reason } } })
  for (let passed = 0; passed < pass; passed++) { await moment(); limit.pass() }
  const result = await pending
  await engine.settle()
  return { ...result, world, engine }
}

test('refund: a small refund is paid without a person', async () => {
  const { data, world } = await refundRun('A-1', 'It arrived broken')
  assert.equal(data.route, 'pay')
  assert.deepEqual(data.payment, { refund: 'refund-A-1-1' })
  assert.equal(world.refunds.length, 1)
  assert.equal(world.messages.length, 1)
})

test('refund: a proposal to refuse is told to the customer with its reason', async () => {
  const { data, world } = await refundRun('A-1', 'I changed my mind')
  assert.equal(data.route, 'refuse')
  assert.equal(data.refusal, 'The reason given is not one the company refunds.')
  assert.equal(world.refunds.length, 0)
  assert.equal(world.messages[0].refusal, data.refusal)
})

test('refund: above the limit a person decides', async () => {
  const yes = await refundRun('A-2', 'It never arrived')
  assert.equal(yes.data.route, 'approve')
  assert.equal(yes.world.refunds[0].amount, 18000)
  const no = await refundRun('A-2', 'It never arrived', world => { world.lead = () => ({ approved: false, note: 'The parcel was signed for.' }) })
  assert.equal(no.data.refusal, 'The parcel was signed for.')
  assert.equal(no.world.refunds.length, 0)
})

test('refund: an approval that does not come within the limit takes the error exit of the step', async () => {
  const { data, world, context } = await refundRun('A-2', 'It never arrived', world => { world.lead = () => null }, 1)
  assert.equal(data.refusal, 'Nobody could approve the refund in time. Please write to us again.')
  assert.equal(world.refunds.length, 0)
  // The error was handled, and it stays in the context.
  assert.deepEqual(context.meta.errors.map(error => [error.type, error.instance]), [['time', 'org.example.handle-refund.approve']])
})

test('refund: a payment that gave no answer is looked up, and never paid twice', async () => {
  const paid = await refundRun('A-1', 'It arrived broken', world => { world.service = 'pays and gives no answer' }, 1)
  assert.equal(paid.world.refunds.length, 1)
  assert.deepEqual(paid.data.payment, { refund: 'refund-A-1-1' })
  const unpaid = await refundRun('A-1', 'It arrived broken', world => { world.service = 'gives no answer' }, 1)
  assert.equal(unpaid.world.refunds.length, 1)
  assert.deepEqual(unpaid.data.payment, { refund: 'refund-A-1-1' })
})

test('refund: a proposal to refund that does not say how much is refused where it is made', async () => {
  const implementations = { ...refund.implementations(refund.createWorld()), 'org.example.propose-decision.start': () => ({ proposal: { decision: 'refund', reason: 'It broke.' } }) }
  const engine = createEngine(support, { implementations, kept: refund.given() })
  const request = { customer: 'ada@example.org', order: 'A-1', reason: 'It broke.' }
  const { error } = await engine.start('org.example.handle-refund', { authority: 'customer', parameters: { request } })
  assert.deepEqual([error.type, error.instance], ['output', 'org.example.propose-decision.start'])
  assert.ok(error.errors.some(({ detail }) => detail === 'amount is missing'))
})

test('refund: an operation that fails is asked again only when it is repeatable', async () => {
  const asked = { order: 0, pay: 0 }
  const world = refund.createWorld()
  const code = refund.implementations(world)
  const engine = createEngine(support, {
    kept: refund.given(),
    attempts: 3,
    implementations: {
      ...code,
      'org.example.find-order.start': (data, kept) => { if (++asked.order < 3) throw new Error('the order system is busy'); return code['org.example.find-order.start'](data, kept) },
      'org.example.pay-refund.start': () => { asked.pay++; throw new Error('the payment service is down') }
    }
  })
  const { error } = await engine.start('org.example.handle-refund', { authority: 'customer', parameters: { request: { customer: 'ada@example.org', order: 'A-1', reason: 'It arrived broken' } } })
  assert.equal(asked.order, 3)
  // Paying is not repeatable: asked once at `pay`, and once at `again` after the look-up found nothing.
  assert.equal(asked.pay, 2)
  assert.equal(error.instance, 'org.example.pay-refund.start')
})

test('refund: an order that does not exist is an error, and the customer is not told a decision', async () => {
  const { error, world } = await refundRun('A-9', 'It arrived broken')
  assert.equal(error.type, 'work')
  assert.equal(error.instance, 'org.example.find-order.start')
  assert.equal(world.messages.length, 0)
})

// ----------------------------------------------------------------- onboarding

const company = example('onboarding')
const hire = name => ({ authority: 'hiring manager', parameters: { employee: { name, 'first-day': '2030-02-11' } } })

test('onboarding: the three teams work at the same time, and the welcome waits for the first day', async () => {
  const world = onboarding.createWorld()
  let ready, dawn
  world.technician = () => new Promise(resolve => { ready = resolve })
  world.dawn = new Promise(resolve => { dawn = resolve })
  const engine = createEngine(company, { implementations: onboarding.implementations(world) })
  const pending = engine.start('org.example.onboard-employee', hire('Ada Park'))
  await moment()
  // The laptop is not ready, and the account and the pay are done already.
  assert.deepEqual([...world.doing].sort(), ['account', 'laptop', 'payroll'])
  assert.deepEqual(engine.kept['org.example.company.it'].accounts, { 'ada.park': 'Ada Park' })
  ready('SN-1')
  await moment()
  assert.equal(world.messages.length, 0)
  dawn()
  const { data } = await pending
  await engine.settle()
  assert.deepEqual(data, { account: 'ada.park', laptop: 'SN-1', payroll: { 'first-pay': '2030-02-28' } })
  assert.deepEqual(world.messages, [{ employee: { name: 'Ada Park', 'first-day': '2030-02-11' }, account: 'ada.park' }])
})

test('onboarding: what a unit keeps outlives the run', async () => {
  const world = onboarding.createWorld()
  const engine = createEngine(company, { implementations: onboarding.implementations(world) })
  const first = await engine.start('org.example.onboard-employee', hire('Ada Park'))
  const second = await engine.start('org.example.onboard-employee', hire('Ada Park'))
  assert.deepEqual([first.data.account, second.data.account], ['ada.park', 'ada.park2'])
  assert.equal(engine.kept['org.example.company.finance'].payroll.length, 2)
})

test('onboarding: when the limit passes the step fails, and the work done is not undone', async () => {
  const world = onboarding.createWorld()
  world.technician = () => null // the laptop never comes
  const limit = limits()
  const engine = createEngine(company, { implementations: onboarding.implementations(world), timer: limit.timer })
  const pending = engine.start('org.example.onboard-employee', hire('Bo Lind'))
  await moment()
  limit.pass()
  const { error } = await pending
  assert.deepEqual(error, { type: 'time', title: 'No answer came within the limit', instance: 'org.example.onboard-employee.start', errors: [{ pointer: '#', detail: 'within P14D' }] })
  assert.deepEqual(engine.kept['org.example.company.it'].accounts, { 'bo.lind': 'Bo Lind' })
})

// ----------------------------------------------------------------------- sync

const job = example('sync')
const customers = () => [
  { id: 'c1', name: 'One', email: 'one@example.org', changed: '2030-01-01T10:00:00Z' },
  { id: 'c2', name: 'Two', changed: '2030-01-01T11:00:00Z' }, // no email: the billing system refuses it
  { id: 'c3', name: 'Three', email: 'three@example.org', changed: '2030-01-01T12:00:00Z' },
  { id: 'c4', name: 'Four', email: 'four@example.org', changed: '2030-01-01T13:00:00Z' },
  { id: 'c5', name: 'Five', email: 'five@example.org', changed: '2030-01-01T14:00:00Z' }
]

test('sync: every page is copied, one refused customer does not stop the others, and the time is kept', async () => {
  const world = sync.createWorld()
  world.changed = customers()
  const engine = createEngine(job, { implementations: sync.implementations(world) })
  const first = await engine.start('org.example.sync-customers', { authority: 'nightly schedule' })
  await engine.settle()
  assert.deepEqual(first.data.totals, { created: 4, updated: 0, refused: 1 })
  assert.equal(first.data.since, undefined)
  assert.equal(world.billing.size, 4)
  assert.deepEqual(engine.kept['org.example.sync.job'], { 'last-sync': '2030-01-02T02:00:00Z' })
  // The refusal was handled inside the procedure that saves: the run holds no error, and the log tells it.
  assert.deepEqual(first.context.meta.errors, [])
  assert.deepEqual(engine.log.filter(entry => entry.status.code === 'error').map(entry => entry.name), ['org.example.save-customer.start'])

  world.now = '2030-01-03T02:00:00Z'
  world.changed.push({ id: 'c1', name: 'One again', email: 'one@example.org', changed: '2030-01-02T09:00:00Z' })
  const second = await engine.start('org.example.sync-customers', { authority: 'nightly schedule' })
  await engine.settle()
  assert.equal(second.data.since, '2030-01-02T02:00:00Z')
  assert.deepEqual(second.data.totals, { created: 0, updated: 1, refused: 0 })
  assert.deepEqual(world.reports, [{ totals: first.data.totals }, { totals: second.data.totals }])
})

test('sync: `concurrency` says how many are saved at the same moment', async () => {
  const world = sync.createWorld()
  world.size = 10
  world.changed = Array.from({ length: 8 }, (unused, index) => ({ id: `d${index}`, name: `D${index}`, email: 'd@example.org', changed: '2030-01-01T09:00:00Z' }))
  const engine = createEngine(job, { implementations: sync.implementations(world) })
  const { data } = await engine.start('org.example.sync-customers', { authority: 'nightly schedule' })
  assert.deepEqual(data.totals, { created: 8, updated: 0, refused: 0 })
  assert.equal(world.most, 5)
})

// ------------------------------------------------------------ context and log

test('a run is one tree in the log, and every entry has the published shape', async () => {
  const entry = new Ajv2020({ strict: false }).compile(JSON.parse(readFileSync(path('schemas/log/2.0.0.schema.json'), 'utf8')))
  let time = 0
  const engine = createEngine(shop, { implementations: coffee.implementations, kept: coffee.given(), now: () => `2030-01-01T08:00:${String(time++).padStart(2, '0')}Z` })
  const { run, context } = await engine.start('coffee.order-drink', drink('Ada'))
  await engine.settle()
  for (const one of engine.log) assert.equal(entry(one), true, JSON.stringify(entry.errors))
  assert.deepEqual([...new Set(engine.log.map(one => one.trace_id))], [run])
  // One entry has no parent: the procedure the run started at. Every other names an entry of the same run.
  const ids = new Set(engine.log.map(one => one.span_id))
  const roots = engine.log.filter(one => !one.parent_span_id)
  assert.deepEqual(roots.map(one => [one.name, one.resource.unit]), [['coffee.order-drink', 'coffee.shop.customer']])
  assert.equal(engine.log.every(one => !one.parent_span_id || ids.has(one.parent_span_id)), true)
  assert.equal(context.meta.execution, roots[0].span_id)
  // A triggered procedure names the step that triggered it.
  const made = engine.log.find(one => one.name === 'coffee.prepare-drink')
  assert.equal(engine.log.find(one => one.span_id === made.parent_span_id).name, 'coffee.print-ticket.tell')
})

test('the same run gives the same log', async () => {
  const once = async () => {
    const engine = open()
    await engine.start('coffee.order-drink', drink('Ada'))
    await engine.settle()
    return engine.log
  }
  assert.deepEqual(await once(), await once())
})

// ------------------------------------------- what the first reader could not tell

// The office of the valid case, changed in memory.
const officeWith = change => {
  const system = readSystem(path('conformance/v2/cases/valid.yaml'))
  change(system.root.units[0].procedures[0].steps)
  return indexSystem(system.root, system.file)
}

test('a step after an error exit reads the error in `/meta/errors` and routes on its kind', async () => {
  const system = officeWith(steps => {
    Object.assign(steps.file, { error: 'why', within: 'PT1M' })
    steps.why = {
      definition: 'Decides what to do about a filing that did not work.',
      reads: { errors: '/meta/errors' },
      redirects: ['late', 'broken'],
      operation: { definition: 'Returns `late` when no answer came in time, and `broken` otherwise.' }
    }
    steps.late = { definition: 'The answer was not filed in time.', redirects: ['end'] }
    steps.broken = { definition: 'The filing failed.', redirects: ['end'] }
  })
  // The check accepts the place: the schema of a context names `meta.errors`.
  assert.deepEqual(check(system).filter(finding => finding.level !== 'report'), [])
  const run = async archive => {
    const limit = limits()
    const engine = createEngine(system, {
      timer: limit.timer,
      implementations: {
        'org.example.answer-letter.start': () => ({ answer: 'Dear Ada' }),
        'org.example.answer-letter.why': ({ errors }) => errors.at(-1).type === 'time' ? 'late' : 'broken',
        'org.example.file-letter.start': archive
      }
    })
    const pending = engine.start('org.example.answer-letter', { authority: 'post', parameters: { letter: { from: 'ada@example.org', text: 'Hello' } } })
    await moment()
    limit.pass()
    const result = await pending
    return { ...result, steps: engine.log.map(entry => entry.name.split('.').pop()) }
  }
  const late = await run(() => new Promise(() => {}))
  assert.ok(late.steps.includes('late') && !late.steps.includes('broken'))
  assert.deepEqual(late.context.meta.errors.map(error => error.type), ['time'])
  const broken = await run(() => { throw new Error('the shelf fell') })
  assert.ok(broken.steps.includes('broken') && !broken.steps.includes('late'))
  assert.deepEqual(broken.context.meta.errors.map(error => error.type), ['work'])
  // The procedure ended at `end`: the error was handled.
  assert.equal(broken.error, undefined)
})

test('with `each`, `expects` is checked on what each call gives back, also for a called procedure', async () => {
  const world = sync.createWorld()
  world.changed = customers()
  const one = readSystem(path('examples/v2/sync/sops.yaml'))
  one.procedures.get('org.example.sync-customers').steps.copy.expects = { $ref: 'schemas.yaml#/components/schemas/SaveCustomerData' }
  const good = await createEngine(one, { implementations: sync.implementations(world) }).start('org.example.sync-customers', { authority: 'nightly schedule' })
  assert.deepEqual(good.data.totals, { created: 4, updated: 0, refused: 1 })
  // A schema of the whole list is refused: one call gives back one object.
  const list = readSystem(path('examples/v2/sync/sops.yaml'))
  list.procedures.get('org.example.sync-customers').steps.copy.expects = { $ref: 'schemas.yaml#/components/schemas/TotalsGiven' }
  const second = sync.createWorld()
  second.changed = customers()
  const bad = await createEngine(list, { implementations: sync.implementations(second) }).start('org.example.sync-customers', { authority: 'nightly schedule' })
  assert.equal(bad.error.type, 'output')
  assert.equal(bad.error.instance, 'org.example.sync-customers.copy')
})

test('nothing is held between two steps: a check in one step and a change in the next do not hold together', async () => {
  // The clerk counts the kept letters in one step and adds one in the next.
  const letters = { $ref: 'schemas.yaml#/components/schemas/Letters' }
  const system = officeWith(steps => {
    steps.start.operation.retrieves = { letters }
    steps.start.redirects = ['keep']
    steps.keep = {
      definition: 'The clerk keeps the letter.',
      reads: { answer: '/data/answer' },
      redirects: ['end'],
      operation: { definition: 'Keeps as many letters as it was told, and one more.', stores: { letters } }
    }
  })
  const letter = { from: 'ada@example.org', text: 'Hello' }
  const engine = createEngine(system, {
    implementations: {
      'org.example.answer-letter.start': async (data, kept) => { await moment(); return { answer: String((kept.letters ?? []).length) } },
      'org.example.answer-letter.keep': ({ answer }) => ({ returns: {}, stores: { letters: Array.from({ length: Number(answer) + 1 }, () => letter) } })
    }
  })
  const ask = () => engine.start('org.example.answer-letter', { authority: 'post', parameters: { letter } })
  const [first, second] = await Promise.all([ask(), ask()])
  // Both runs counted before either kept: two letters came, and one is kept.
  assert.deepEqual([first.data.answer, second.data.answer], ['0', '0'])
  assert.equal(engine.kept['org.example.office.clerk'].letters.length, 1)
})

test('what a procedure outside the root answers is checked against `expects` of the step that asked', async () => {
  const system = readSystem(path('conformance/v2/cases/root-depends.yaml'))
  const letter = { from: 'ada@example.org', text: 'Hello' }
  const run = async (answer, filed) => {
    const engine = createEngine(system, {
      implementations: { 'org.example.answer-letter.start': () => ({ answer }) },
      outside: { 'org.example.file-letter': () => filed }
    })
    return engine.start('org.example.answer-letter', { authority: 'post', parameters: { letter } })
  }
  assert.equal((await run('Dear Ada', { reference: 'R-1' })).data.reference, 'R-1')
  // What the outside answers is checked against `expects` of the step that asked.
  const wrong = await run('Dear Ada', { number: 1 })
  assert.deepEqual([wrong.error.type, wrong.error.instance], ['output', 'org.example.answer-letter.file'])
})

test('a schema in any folder refers to a published schema by its `$id`, and nothing is fetched', async () => {
  const { createSchemas } = await import('../tools/v2/schemas.mjs')
  const elsewhere = '/elsewhere/schemas.yaml'
  const schemas = createSchemas({
    [elsewhere]: { components: { schemas: { Context: { allOf: [{ $ref: 'https://sops.me/specification/2.0.0/schemas/context.schema.json' }, { properties: { authority: { type: 'string' } } }] } } } }
  })
  const reference = { $ref: '#/components/schemas/Context' }
  const meta = { run: 'r', execution: 'e', errors: [] }
  assert.deepEqual(schemas.problems(reference, elsewhere, { authority: 'post', parameters: {}, data: {}, meta }), [])
  // The published schema asks for `meta`: the reference reached it.
  assert.deepEqual(schemas.problems(reference, elsewhere, { authority: 'post', parameters: {}, data: {} }), [{ pointer: '#', detail: 'meta is missing' }])
  assert.equal(schemas.named(reference, elsewhere, ['meta', 'errors']), true)
})
