// Prints what somebody has to ask before the work on a part of a document of
// version 2.0.0 starts. The questions are in questions.yaml. A question is left
// out when the document answers it.
//
//   node tools/v2/clarify.mjs operation --as builder
//   node tools/v2/clarify.mjs examples/v2/refund/sops.yaml handle-refund.sort --as builder
//
// With a kind of thing in place of a document, it prints all questions about it.
//
// No network access, clock or random source.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { needs } from './describe.mjs'
import { ask, callsOf, list, procedureOf, readSystem, written } from './read.mjs'

export const questions = parse(readFileSync(new URL('questions.yaml', import.meta.url), 'utf8'))
export const kinds = ['unit', 'procedure', 'step', 'operation']
export const roles = ['writer', 'builder', 'operator']

// Everything that is asked about, in the order of the document. `inside` holds
// the ids of what encloses it, and `has` what the conditions of a question name.
export function things(system) {
  const found = []
  const need = needs(system)
  const started = need.start.map(one => one.procedure)
  const enclosing = id => id ? [id, ...enclosing(system.parent.get(id))] : []
  for (const [id, unit] of system.units) {
    const kept = need.keep.filter(one => one.unit === id)
    found.push({ kind: 'unit', address: id, inside: enclosing(system.parent.get(id)), has: {
      procedures: list(unit.procedures).map(procedureOf),
      stores: kept.filter(one => !one.given).map(one => one.name),
      settings: kept.filter(one => one.given).map(one => one.name),
      outside: unit === system.root ? [...need.give, ...need.hear] : []
    } })
    for (const procedure of list(unit.procedures).filter(written)) {
      const units = system.executors.get(procedure.id) ?? []
      const inside = units.flatMap(enclosing)
      found.push({ kind: 'procedure', address: procedure.id, inside, has: { started: started.filter(one => one === procedure.id) } })
      for (const [key, step] of Object.entries(procedure.steps ?? {})) {
        if (key === 'end' || key === 'error' || !written(step)) continue
        const address = `${procedure.id}.${key}`
        const nobody = (relation, asked) => asked.filter(one => units.some(unit => ask(system, unit, relation, one, true).failed))
        const calls = callsOf(step)
        const triggers = typeof step.triggers === 'string' ? [step.triggers] : list(step.triggers)
        found.push({ kind: 'step', address, inside: [...inside, procedure.id], has: {
          calls,
          triggers,
          nobody: [...nobody('depends', calls), ...nobody('triggers', triggers)],
          within: list(step.within && [step.within]),
          error: list(step.error && [step.error])
        } })
        const operation = step.operation
        if (!operation) continue
        const decides = list(step.redirects).length > 1 ? step.redirects : []
        found.push({ kind: 'operation', address, inside: [...inside, procedure.id], has: {
          decides,
          reads: Object.keys(step.reads ?? {}),
          writes: Object.keys(step.writes ?? {}),
          knows: [...Object.keys(step.reads ?? {}), ...Object.keys(operation.retrieves ?? {})],
          receives: list((operation.receives ?? step.passes) && ['receives']),
          returns: list((operation.returns ?? step.expects ?? decides[0]) && ['returns']),
          repeatable: list(operation.repeatable && ['repeatable'])
        } })
      }
    }
  }
  return found
}

const has = (thing, name) => thing.has[name].length > 0

// The questions about a thing and everything inside it, for one role or for all.
// Without a name, about the whole document.
export function clarify(system, name, role) {
  const all = things(system)
  const addresses = [...new Set(all.map(thing => thing.address))]
  const named = !name || addresses.includes(name) ? [name] : addresses.filter(address => address.endsWith(`.${name}`))
  if (named.length !== 1) {
    throw new Error(named.length ? `NOT_ONE ${name} can be ${named.join(', ')}` : `NOT_FOUND no unit, procedure or step is called ${name}`)
  }
  return all
    .filter(thing => !name || thing.address === named[0] || thing.inside.includes(named[0]))
    .flatMap(thing => questions
      .filter(one => one.of === thing.kind && (!role || one.for.includes(role)))
      .filter(one => list(one.when).every(name => has(thing, name)) && !list(one.unless).some(name => has(thing, name)))
      .map(one => ({ address: thing.address, code: one.code, open: one.open === true, about: one.about ? thing.has[one.about] : [], ask: one.ask, answer: one.answer })))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const words = process.argv.slice(2)
  const at = words.indexOf('--as')
  const role = at < 0 ? undefined : words.splice(at, 2)[1]
  const [file, name] = words
  if (!file || words.length > 2 || (at >= 0 && !roles.includes(role))) {
    console.error(`USAGE node tools/v2/clarify.mjs <document> [<name>] [--as ${roles.join('|')}]`)
    console.error(`      node tools/v2/clarify.mjs ${kinds.join('|')} [--as ${roles.join('|')}]`)
    process.exit(2)
  }
  const print = one => {
    console.log(`  ${one.open === undefined ? '' : one.open ? 'open  ' : 'read  '}${one.code}${one.about?.length ? `: ${one.about.join(', ')}` : ''}`)
    console.log(`    ${one.ask}`)
    console.log(`    Answer in: ${one.answer}`)
  }
  if (kinds.includes(file)) {
    console.log(`About every ${file}`)
    for (const { open, about, ...one } of questions.filter(one => one.of === file && (!role || one.for.includes(role)))) print(one)
    process.exit(0)
  }
  let asked
  try {
    asked = clarify(readSystem(file), name, role)
  } catch (error) {
    console.error(/^[A-Z_]+ /.test(error.message) ? error.message : `UNREADABLE ${error.message}`)
    process.exit(2)
  }
  let last
  for (const one of asked) {
    if (one.address !== last) console.log(`${last ? '\n' : ''}${one.address}`)
    last = one.address
    print(one)
  }
  const open = asked.filter(one => one.open).length
  console.log(`\n${open} open: the document does not say it. ${asked.length - open} to read: look for the answer in its sentences, and ask when it is not there`)
}
