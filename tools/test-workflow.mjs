// Run the cases of workflow test scripts. See docs/testing.md.
// node tools/test-workflow.mjs [--whole] [--max-turns N] SCRIPT...
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { inOrder } from './canonical.mjs'
import { drive, entryFor, inside, readScript } from './script.mjs'
import { renderTrace } from './trace.mjs'

function mismatch({ status, step, value }, expect) {
  const actual = { status, step, value, ...(status === 'terminated' && value) }
  if (status === 'terminated') actual.value = value.value
  return Object.keys(expect).filter(key => !isDeepStrictEqual(actual[key], expect[key]))
    .map(key => key + ' is ' + JSON.stringify(actual[key]) + ', expected ' + JSON.stringify(expect[key]))
}

// Calls start as early as possible and settle by position unless `order` says otherwise.
// `notes` keeps what was taken, for each table by its path, which is the
// name that a problem gives it: the keys of the table, the calls that were
// answered with it, the workflow that ran with it, and the answers that
// stood in for one. Two tables with the same content are two tables, also
// when the document that was read holds them as one object.
function run(workflow, input, answers, order = [], notes, path = '') {
  const rank = name => order.includes(name) ? order.indexOf(name) : Infinity
  const choose = (open, claimable) => claimable ? -1 :
    open.reduce((best, name, i) => rank(name) < rank(open[best]) ? i : best, 0)
  const noted = kind => notes[kind].get(path) ?? notes[kind].set(path, new Set()).get(path)
  const [taken, called] = [noted('taken'), noted('called')]
  // An answer for the step wins. Without one the workflow that answers the
  // call runs in the same way, with the answers written under the step.
  const respond = (name, request, child) => {
    const [key, answer] = entryFor(answers, name)
    called.add(name)
    if (answer) taken.add(key)
    if (child && answer && !answer.answers) notes.stubbed.push(path + key)
    if (!child || (answer && !answer.answers)) return answer
    if (answer) notes.ran.set(path + key + '.', child)
    return { ending: inside(name, () => run(child, request.input, answer?.answers ?? {}, answer?.order, notes, path + key + '.')) }
  }
  return drive(workflow, input, respond, choose, notes.turns)
}

// The answers of a case that name no step, those that no call took, and the
// names in `order` that no call had. Each is named by its keys from the top
// of the case, joined with a dot.
function idle(workflow, answers, order = [], { taken, called, ran }, path = '', found = { unknown: [], unused: [], unordered: [] }) {
  const steps = new Set(workflow.bundle.plan.nodes.map(node => node.id))
  found.unordered.push(...order.filter(name => !called.get(path)?.has(name)).map(name => path + name))
  for (const key of Object.keys(answers)) {
    const below = path + key + '.'
    if (!steps.has(key.split('/')[0])) found.unknown.push(path + key)
    else if (!taken.get(path)?.has(key)) found.unused.push(path + key)
    else if (ran.has(below)) idle(ran.get(below), answers[key].answers, answers[key].order, { taken, called, ran }, below, found)
  }
  return found
}

// `stubbed` names the answers that were taken at a step although a listed
// workflow answers it. With `whole` they are a problem. `turns` bounds each
// run of the case.
export function runCase(workflow, { input, answers, order, expect }, { whole = false, turns } = {}) {
  const notes = { taken: new Map(), called: new Map(), ran: new Map(), stubbed: [], turns }
  try {
    const result = run(workflow, input, answers, order, notes)
    const { unknown, unused, unordered } = idle(workflow, answers, order, notes)
    const stubbed = inOrder(notes.stubbed)
    const named = [['UNKNOWN_STEP', unknown], ['UNUSED_ANSWER', unused], ['UNUSED_ORDER', unordered], ['STUBBED', whole ? stubbed : []]]
      .filter(([, names]) => names.length).map(([code, names]) => [code, ...inOrder(names)].join(' '))
    return { problems: [...mismatch(result, expect), ...named], stubbed, ...result }
  } catch (error) {
    if (!/^[A-Z][A-Z_]+/.test(error.message)) throw error
    return { problems: [error.message], stubbed: [], entries: [] }
  }
}

export const runCases = ({ script, ...workflow }, options) =>
  (script.cases ?? []).map(item => ({ name: item.name, ...runCase(workflow, item, options) }))
export const runScript = (url, options) => runCases(readScript(url), options)

if (import.meta.main) {
  const { positionals: files, values } = parseArgs({ allowPositionals: true,
    options: { whole: { type: 'boolean', default: false }, 'max-turns': { type: 'string' } } })
  const turns = values['max-turns'] === undefined ? undefined : Number(values['max-turns'])
  if (!files.length || (turns !== undefined && !(Number.isSafeInteger(turns) && turns >= 0)))
    throw Error('Expected [--whole] [--max-turns N] SCRIPT...')
  let failed = 0
  for (const file of files) for (const { name, problems, stubbed, entries } of runScript(pathToFileURL(file), { whole: values.whole, turns })) {
    console.log((problems.length ? 'FAIL ' : 'ok   ') + file + ': ' + name)
    if (stubbed.length) console.log('     stubbed: ' + stubbed.join(' '))
    if (!problems.length) continue
    failed++
    const path = renderTrace(entries.map(entry => ({ ...entry, reads: [] })))
    console.log([...problems, ...path.trimEnd().split('\n')].map(line => '     ' + line).join('\n'))
  }
  process.exitCode = failed ? 1 : 0
}
