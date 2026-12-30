// Runs the fixed runs of conformance/v2/runs with the small engine. The
// answers of the operations are read from the file, so what is tested is the
// engine: what it passes, where it goes next, what it keeps and what it logs.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { check, passes } from '../tools/v2/check.mjs'
import { readSystem } from '../tools/v2/read.mjs'
import { createEngine } from '../tools/v2/run.mjs'

const folder = fileURLToPath(new URL('../conformance/v2/runs', import.meta.url))
const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value))

// The entries inside a procedure are in the order they were executed. Those
// inside a step may have run at the same time: they have no order.
function ordered({ name, unit, status, inside = [] }, procedure) {
  const entries = inside.map(entry => ordered(entry, !procedure))
  if (!procedure) entries.sort((one, other) => JSON.stringify(one) < JSON.stringify(other) ? -1 : 1)
  return { name, unit, status, inside: entries }
}

// `slow` is the address of the operation that takes its time to answer. With
// it, triggered work starts at once. Without it, after the run has ended.
async function replay(file, slow) {
  const run = parse(readFileSync(file, 'utf8'))
  const system = readSystem(resolve(dirname(file), run.document))
  const unexpected = []
  const limits = []

  // One answer is given once, to the call that brings what the answer receives.
  const answering = (lists, retrieving) => Object.fromEntries(Object.entries(lists ?? {}).map(([address, answers]) => {
    const left = [...answers]
    const answer = async (receives, retrieves) => {
      const index = left.findIndex(one => isDeepStrictEqual(one.receives, plain(receives)) && (!retrieving || isDeepStrictEqual(one.retrieves ?? {}, plain(retrieves) ?? {})))
      if (index < 0) { unexpected.push({ address, receives, retrieves }); throw new Error('the file has no answer for this call') }
      const [one] = left.splice(index, 1)
      if (address === slow) await new Promise(done => setTimeout(done, 30))
      if (one.fails) throw new Error('fails')
      if (one.silent) return new Promise(() => {})
      return 'stores' in one ? { returns: one.returns, stores: one.stores } : one.returns
    }
    return [address, { answer, left }]
  }))
  const operations = answering(run.answers, true)
  const outside = answering(run.outside, false)
  const code = lists => Object.fromEntries(Object.entries(lists).map(([address, { answer }]) => [address, answer]))

  const engine = createEngine(system, {
    implementations: code(operations),
    outside: code(outside),
    kept: structuredClone(run.kept ?? {}),
    timer: () => new Promise(pass => limits.push(pass))
  })
  const { procedure, ...given } = run.start
  const pending = engine.start(procedure, given)
  let ended = false
  pending.finally(() => { ended = true })
  const early = []
  while (slow && !ended && early.length < 100) {
    early.push(engine.settle())
    await new Promise(done => setTimeout(done, 1))
  }
  if (JSON.stringify(run).includes('"silent":true')) {
    await new Promise(done => setTimeout(done, 100)) // everything that answers has answered
    limits.splice(0).forEach(pass => pass())
  }
  const result = await pending
  await Promise.all(early)
  await engine.settle()

  const problem = (error, expected) => ({
    type: error.type,
    instance: error.instance,
    ...(expected?.pointers ? { pointers: [...new Set(error.errors.map(one => one.pointer))].sort() } : {})
  })
  const tree = entry => ({
    name: entry.name,
    unit: entry.resource.unit,
    status: entry.status.code,
    inside: engine.log.filter(one => one.parent_span_id === entry.span_id).map(tree)
  })
  return {
    system,
    unexpected,
    notAsked: [...Object.entries(operations), ...Object.entries(outside)].filter(([, { left }]) => left.length).map(([address]) => address),
    result: result.error
      ? { error: problem(result.error, run.result.error) }
      : { data: plain(result.data), errors: result.context.meta.errors.map((error, index) => problem(error, run.result.errors[index])) },
    keeps: plain(Object.fromEntries(Object.entries(engine.kept).filter(([, things]) => Object.keys(things).length))),
    log: ordered(tree(engine.log.find(entry => !entry.parent_span_id)), true),
    expected: { result: run.result, keeps: run.keeps, log: ordered(run.log, true) }
  }
}

for (const name of readdirSync(folder)) {
  // A run must not depend on how fast an operation answers: every engine has
  // its own order for what happens at the same time. So each operation is the
  // slow one once.
  test(`run ${name.replace(/\.yaml$/, '')}`, async () => {
    const { answers } = parse(readFileSync(resolve(folder, name), 'utf8'))
    for (const slow of [undefined, ...Object.keys(answers)]) {
      const { system, unexpected, notAsked, result, keeps, log, expected } = await replay(resolve(folder, name), slow)
      assert.equal(passes(check(system)), true)
      assert.deepEqual(unexpected, [])
      assert.deepEqual(notAsked, [])
      assert.deepEqual({ result, keeps, log }, expected)
    }
  })
}

test('the page about the runs names every key the files use', () => {
  const page = readFileSync(resolve(folder, '../README.md'), 'utf8')
  for (const name of readdirSync(folder)) {
    const run = parse(readFileSync(resolve(folder, name), 'utf8'))
    const answers = [...Object.values(run.answers), ...Object.values(run.outside ?? {})].flat()
    for (const key of [...Object.keys(run), ...answers.flatMap(answer => Object.keys(answer))]) assert.match(page, new RegExp(`\\| \`${key}(: true)?\` \\|`), key)
  }
})
