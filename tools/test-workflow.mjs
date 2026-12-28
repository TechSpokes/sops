// Run the cases of workflow test scripts. See docs/testing.md.
// node tools/test-workflow.mjs SCRIPT...
import { isDeepStrictEqual } from 'node:util'
import { pathToFileURL } from 'node:url'
import { drive, inside, lookup, readScript } from './script.mjs'
import { renderTrace } from './trace.mjs'

function mismatch({ status, step, value }, expect) {
  const actual = { status, step, value, ...(status === 'terminated' && value) }
  if (status === 'terminated') actual.value = value.value
  return Object.keys(expect).filter(key => !isDeepStrictEqual(actual[key], expect[key]))
    .map(key => key + ' is ' + JSON.stringify(actual[key]) + ', expected ' + JSON.stringify(expect[key]))
}

// Calls start as early as possible and settle by position unless `order` says otherwise.
function run(workflow, input, answers, order = []) {
  const rank = name => order.includes(name) ? order.indexOf(name) : Infinity
  const choose = (open, claimable) => claimable ? -1 :
    open.reduce((best, name, i) => rank(name) < rank(open[best]) ? i : best, 0)
  // An answer for the step wins. Without one the workflow that answers the
  // call runs in the same way, with the answers written under the step.
  const respond = (name, request, child) => {
    const answer = lookup(answers, name)
    if (!child || (answer && !answer.answers)) return answer
    return { ending: inside(name, () => run(child, request.input, answer?.answers ?? {}, answer?.order)) }
  }
  return drive(workflow, input, respond, choose)
}

export function runCase(workflow, { input, answers, order, expect }) {
  try {
    const result = run(workflow, input, answers, order)
    return { problems: mismatch(result, expect), ...result }
  } catch (error) {
    if (!/^[A-Z][A-Z_]+/.test(error.message)) throw error
    return { problems: [error.message], entries: [] }
  }
}

export const runCases = ({ script, ...workflow }) =>
  (script.cases ?? []).map(item => ({ name: item.name, ...runCase(workflow, item) }))
export const runScript = url => runCases(readScript(url))

if (import.meta.main) {
  const files = process.argv.slice(2)
  if (!files.length) throw Error('Expected SCRIPT...')
  let failed = 0
  for (const file of files) for (const { name, problems, entries } of runScript(pathToFileURL(file))) {
    console.log((problems.length ? 'FAIL ' : 'ok   ') + file + ': ' + name)
    if (!problems.length) continue
    failed++
    const path = renderTrace(entries.map(entry => ({ ...entry, reads: [] })))
    console.log([...problems, ...path.trimEnd().split('\n')].map(line => '     ' + line).join('\n'))
  }
  process.exitCode = failed ? 1 : 0
}
