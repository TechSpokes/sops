// Look for weak spots before the first run. See docs/checking.md.
// node tools/check.mjs WORKFLOW DEPENDENCIES
// node tools/check.mjs --examples writes the reports of all example workflows.
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { compile } from './plan.mjs'
import { endings, renderEndings } from './endings.mjs'
import { lint } from './lint.mjs'
import { loadDependencies, planExample } from './plan-example.mjs'
import { describeFinding } from './workflow.mjs'

export function inspect(source, deps, file) {
  const { bundle, diagnostics } = compile(source, deps, file)
  return { diagnostics, warnings: lint(bundle, deps.sources), endings: endings(bundle) }
}

export function render({ diagnostics, warnings, endings }) {
  const section = (title, lines) => title + '\n' + (lines || 'none\n')
  return [section('Depends on data', diagnostics.map(d => d.status + ' ' + describeFinding(d) + '\n').join('')),
    section('Warnings', warnings.map(w => w.code + ' ' + w.pointer + '\n  ' + w.message + '\n').join('')),
    section('Endings', renderEndings(endings))].join('\n')
}

const examples = { 'workflows/advanced.yaml': 'plans', 'workflows/coffee-payment.yaml': 'plans',
  'workflows/coffee-shop.yaml': 'plans', 'workflows/repeated-review.yaml': 'plans', 'support/workflow.yaml': 'support',
  'orders/workflow.yaml': 'orders', 'orders/review.yaml': 'orders' }
// A workflow that does not compile: every wrong field, each with its line.
export const renderRejection = ({ file, findings }) =>
  (findings.length === 1 ? '1 field is wrong' : findings.length + ' fields are wrong') + '\n' +
  findings.map(f => describeFinding(f, ' at ' + file + ':' + f.line + ':' + f.col) + '\n').join('')

export const exampleReports = () => Object.fromEntries(Object.entries(examples).map(([file, directory]) => {
  const url = new URL('../examples/' + file, import.meta.url)
  return [file, inspect(readFileSync(url, 'utf8'), planExample(directory), file)]
}))

if (import.meta.main) {
  const [file, directory, ...rest] = process.argv.slice(2)
  if (file === '--examples') writeFileSync(new URL('../conformance/reports.json', import.meta.url),
    JSON.stringify(exampleReports(), null, 2) + '\n')
  else if (!directory || rest.length) throw Error('Expected WORKFLOW DEPENDENCIES')
  else {
    try {
      process.stdout.write(render(inspect(readFileSync(file, 'utf8'), loadDependencies(pathToFileURL(directory + '/')), file)))
    } catch (error) {
      if (!error.findings) throw error
      process.stdout.write(renderRejection(error))
      process.exitCode = 1
    }
  }
}
