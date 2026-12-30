// Writes the pictures of the examples of version 2.0.0: beside each example
// a page views.md, and one BPMN file for each procedure that can be started
// from outside the system.
//
//   node tools/v2/render-views.mjs          writes the files
//   node tools/v2/render-views.mjs --check  fails with STALE_SNAPSHOT when a file differs
//
// Each page ends with one run of the example. The run is fixed here: the
// stand-in implementations of the example answer, and no clock is given.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as coffee from '../../examples/v2/coffee-shop/implementations.mjs'
import * as onboarding from '../../examples/v2/onboarding/implementations.mjs'
import * as refund from '../../examples/v2/refund/implementations.mjs'
import * as repair from '../../examples/v2/repair/implementations.mjs'
import * as sync from '../../examples/v2/sync/implementations.mjs'
import { bpmn } from './bpmn.mjs'
import { check } from './check.mjs'
import { needs } from './describe.mjs'
import { readSystem } from './read.mjs'
import { createEngine } from './run.mjs'
import { page } from './views.mjs'

const RUNS = {
  'coffee-shop': {
    title: 'A latte is ordered, paid, made and collected',
    host: () => ({ implementations: coffee.implementations, kept: coffee.given() }),
    start: ['coffee.order-drink', { authority: 'Ada', parameters: { order: { drink: 'latte', size: 'medium', name: 'Ada' }, card: 'valid' } }]
  },
  refund: {
    title: 'A refund above the limit is approved by the team lead and paid',
    host: () => ({ implementations: refund.implementations(refund.createWorld()), kept: refund.given() }),
    start: ['org.example.handle-refund', { authority: 'customer', parameters: { request: { customer: 'bo@example.org', order: 'A-2', reason: 'It never arrived' } } }]
  },
  onboarding: {
    title: 'A new employee is set up and welcomed',
    host: () => ({ implementations: onboarding.implementations(onboarding.createWorld()) }),
    start: ['org.example.onboard-employee', { authority: 'hiring manager', parameters: { employee: { name: 'Ada Park', 'first-day': '2030-02-11' } } }]
  },
  sync: {
    title: 'Three changed customers are copied, and one of them is refused',
    host: () => {
      const world = sync.createWorld()
      world.changed = [
        { id: 'c1', name: 'One', email: 'one@example.org', changed: '2030-01-01T10:00:00Z' },
        { id: 'c2', name: 'Two', changed: '2030-01-01T11:00:00Z' },
        { id: 'c3', name: 'Three', email: 'three@example.org', changed: '2030-01-01T12:00:00Z' }
      ]
      return { implementations: sync.implementations(world) }
    },
    start: ['org.example.sync-customers', { authority: 'nightly schedule' }]
  },
  repair: {
    title: 'A price above the limit is accepted, and the bicycle is repaired',
    host: () => {
      const world = { ...repair.createWorld(), price: 9000 }
      return { implementations: repair.implementations(world), outside: repair.outside(world), kept: repair.given() }
    },
    start: ['org.example.repair-bicycle', { authority: 'customer', parameters: { customer: { name: 'Ada', phone: '555-0100' }, bicycle: { description: 'A blue city bicycle', problem: 'The brakes do not hold' } } }]
  }
}

// The files of one example, by name.
export async function render(name) {
  const file = fileURLToPath(new URL(`../../examples/v2/${name}/sops.yaml`, import.meta.url))
  const text = readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
  const system = readSystem(file)
  const run = RUNS[name]
  const engine = createEngine(system, run.host())
  await engine.start(...run.start)
  await engine.settle()
  const written = {}
  const files = []
  for (const { procedure } of needs(system).start) {
    const { xml, notes } = bpmn(system, procedure)
    written[`${procedure}.bpmn`] = xml
    files.push({ name: `${procedure}.bpmn`, holds: [`${system.procedures.get(procedure).name ?? procedure} as BPMN 2.0, for a process modelling tool.`, ...notes].join(' ') })
  }
  written['views.md'] = page(system, {
    text,
    findings: check(system).filter(finding => finding.level !== 'report'),
    runs: [{ title: run.title, log: engine.log }],
    files,
    generator: 'node tools/v2/render-views.mjs'
  })
  return written
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const checking = process.argv.includes('--check')
  for (const name of Object.keys(RUNS)) {
    for (const [file, content] of Object.entries(await render(name))) {
      const output = new URL(`../../examples/v2/${name}/${file}`, import.meta.url)
      if (!checking) writeFileSync(output, content)
      else {
        let found = ''
        try { found = readFileSync(output, 'utf8').replaceAll('\r\n', '\n') } catch {}
        if (found !== content) throw Error(`STALE_SNAPSHOT examples/v2/${name}/${file}`)
      }
    }
  }
}
