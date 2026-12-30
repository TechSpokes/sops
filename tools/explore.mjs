// Run a workflow with every combination of sample answers and every order.
// node tools/explore.mjs SCRIPT [--max-runs N] [--seed S] [--max-turns N]. See docs/testing.md.
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { inOrder, ordered } from './canonical.mjs'
import { childOutcome } from './children.mjs'
import { random } from './generate-workflows.mjs'
import { drive, inside, lookup, readScript } from './script.mjs'

// The answers to try for one call: the output, the alternatives as written,
// each declared error in the canonical order of the codes, then a fault.
function options(node, name, sample) {
  if (node.approval) return ['approved', 'rejected', 'timeout'].map(kind => ({ signal: { kind } }))
  if (!Object.hasOwn(sample, 'ok')) throw Error('MISSING_SAMPLE ' + name)
  const values = [sample.ok, ...(sample.alternatives ?? [])]
  if (node.wait) return [...values.map(value => ({ signal: { kind: 'reply', value } })), { signal: { kind: 'timeout' } }]
  const operation = node.parallel?.[name.split('/')[1]]?.operation ?? node.operation
  return [...values.map(ok => ({ ok })), ...inOrder(Object.keys(operation.errors)).map(code => {
    if (!Object.hasOwn(sample.errors ?? {}, code)) throw Error('MISSING_SAMPLE ' + name + ' ' + code)
    return { error: { code, value: sample.errors[code] } }
  }), { fault: sample.fault ?? {} }]
}

// Visit every list of choices. `run` asks `pick(n)` for a number below n. The
// next question may only depend on earlier answers.
function* everyChoice(run) {
  let prefix = []
  for (;;) {
    const asked = []
    const pick = size => {
      const choice = prefix[asked.length] ?? 0
      asked.push({ choice, size })
      return choice
    }
    yield run(pick)
    while (asked.length && asked.at(-1).choice + 1 === asked.at(-1).size) asked.pop()
    if (!asked.length) return
    prefix = asked.map(({ choice }) => choice)
    prefix[prefix.length - 1]++
  }
}

// `maxRuns` bounds the systematic search for each input, and `turns` each
// run.
export const explore = (workflow, inputs, limits) => search(workflow, inputs, limits).report

// The report, and the distinct ways the workflow ended for a caller.
function search({ script, ...workflow }, inputs, { maxRuns = 2000, seed = '1', turns } = {}) {
  const nodes = new Map(workflow.bundle.plan.nodes.map(node => [node.id, node]))
  // A 1.0 workflow starts every call that can start before one finishes, as
  // map.mjs issues the whole window at once. Later versions claim one by one.
  const together = workflow.bundle.plan.schemaVersion === '1.0.0'
  const endings = new Map()
  const outcomes = new Map()
  const flags = new Map()
  const explored = new Map()
  let runs = 0
  let complete = true
  const flag = (code, detail, answers) => {
    const key = code + ' ' + detail
    if (!flags.has(key)) flags.set(key, { code, detail, answers })
  }

  // The endings of the workflow that answers a call are the samples of the
  // call. Its own samples are written under the step.
  function called(name, child, input, samples) {
    const key = JSON.stringify([name, input])
    if (!explored.has(key)) {
      const found = inside(name, () => search({ script: { samples }, ...child }, [input], { maxRuns, seed, turns }))
      for (const { code, detail, answers } of found.report.flags) flag(code, name + ': ' + detail, { [name]: { answers } })
      complete &&= found.report.complete
      explored.set(key, found.outcomes.map(ending => ({ ending })))
    }
    return explored.get(key)
  }

  // One run. An occurrence keeps its answer in every order.
  function once(input, answers, pickAnswer, pickOrder) {
    runs++
    const respond = (name, { step, input: sent }, child) => {
      if (!answers.has(name)) {
        const sample = lookup(script.samples ?? {}, name) ?? {}
        const list = child && !Object.hasOwn(sample, 'ok') ? called(name, child, sent, sample.samples ?? {}) :
          options(nodes.get(step), name, sample)
        if (!list.length) throw Error('STUCK')
        answers.set(name, list[pickAnswer(list.length)])
      }
      return answers.get(name)
    }
    const choose = (open, claimable) => {
      if (claimable && together) return -1
      const count = open.length + (claimable ? 1 : 0)
      return (count > 1 ? pickOrder(count) : 0) - (claimable ? 1 : 0)
    }
    try {
      const { status, value, step } = drive(workflow, input, respond, choose, turns)
      const outcome = JSON.stringify(ordered(childOutcome({ status, value })))
      if (!outcomes.has(outcome)) outcomes.set(outcome, { status, step, value })
      const { fault, code } = status === 'terminated' ? value : {}
      if (fault === 'evaluation') flag('EVALUATION_FAULT', step + ' ' + code, Object.fromEntries(answers))
      const ending = [step, status, ...(status === 'terminated' ? [fault ?? code] : [])].join(' ')
      endings.set(ending, (endings.get(ending) ?? 0) + 1)
      return ending + (fault ? ' ' + code : '')
    } catch (error) {
      if (!['STUCK', 'RUN_LIMIT'].includes(error.message)) throw error
      flag(error.message, 'no ending', Object.fromEntries(answers))
      return error.message
    }
  }
  function compare(found, answers) {
    if (found.size > 1) flag('ORDER_DEPENDENT', [...found].sort().join(' or '), Object.fromEntries(answers))
  }

  // False when the bound was reached first.
  function exhaust(input) {
    const limit = runs + maxRuns
    for (const { answers, orders } of everyChoice(pickAnswer => {
      const answers = new Map()
      return { answers, orders: everyChoice(pickOrder => once(input, answers, pickAnswer, pickOrder)) }
    })) {
      const found = new Set()
      for (const ending of orders) {
        found.add(ending)
        if (runs >= limit) break
      }
      compare(found, answers)
      if (runs >= limit) return false
    }
    return true
  }
  inputs.forEach((input, index) => {
    if (exhaust(input)) return
    complete = false
    // Sample the whole space instead of only its first corner.
    for (let i = 0; i < maxRuns / 4; i++) {
      const { below } = random([seed, index, i].join('.'))
      const answers = new Map()
      compare(new Set(Array.from({ length: 4 }, () => once(input, answers, below, below))), answers)
    }
  })
  const reached = new Set([...endings.keys()].map(ending => ending.split(' ')[0]))
  const unreached = workflow.bundle.plan.nodes.filter(node => (node.return || node.fail) && !reached.has(node.id))
  // A caller sees results first, then declared errors, then faults.
  const rank = ({ status, value }) => status === 'returned' ? 0 : value?.fault ? 2 : 1
  const sorted = [...outcomes].sort(([a, x], [b, y]) => rank(x) - rank(y) || (a < b ? -1 : 1)).map(([, ending]) => ending)
  return { outcomes: sorted, report: { runs, complete, ...(!complete && { seed }), endings: Object.fromEntries([...endings].sort()),
    unreached: unreached.map(node => node.id), flags: [...flags.values()] } }
}

// The distinct inputs of all cases.
export const scriptInputs = ({ script }) =>
  [...new Map((script.cases ?? []).map(({ input }) => [JSON.stringify(input), input])).values()]

if (import.meta.main) {
  const { positionals, values } = parseArgs({ allowPositionals: true,
    options: { 'max-runs': { type: 'string', default: '2000' }, seed: { type: 'string', default: '1' }, 'max-turns': { type: 'string' } } })
  const maxRuns = Number(values['max-runs'])
  const turns = values['max-turns'] === undefined ? undefined : Number(values['max-turns'])
  if (positionals.length !== 1 || !Number.isSafeInteger(maxRuns) || maxRuns < 1 || (turns !== undefined && !(Number.isSafeInteger(turns) && turns >= 0)))
    throw Error('Expected SCRIPT [--max-runs N] [--seed S] [--max-turns N]')
  const workflow = readScript(pathToFileURL(positionals[0]))
  const report = explore(workflow, scriptInputs(workflow), { maxRuns, seed: values.seed, turns })
  console.log(JSON.stringify(report, null, 2))
  process.exitCode = report.flags.length ? 1 : 0
}
