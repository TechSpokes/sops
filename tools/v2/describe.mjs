// Derives from a document of version 2.0.0 what it tells without being run:
// what the system needs from the place where it runs, every decision with
// the information it is taken on, and each operation as its implementer
// receives it.
//
//   node tools/v2/describe.mjs examples/v2/refund/sops.yaml
//   node tools/v2/describe.mjs examples/v2/refund/sops.yaml org.example.handle-refund.sort
//
// With the address of a step, it prints the operation of that step, complete.
//
// No network access, clock or random source.
import { fileURLToPath } from 'node:url'
import { stringify } from 'yaml'
import { ask, callsOf, list, procedureOf, readSystem, stepsOf } from './read.mjs'

const executorsOf = (system, id) => system.executors.get(id) ?? []

// What the place where the system runs must supply. See docs/v2/host.md.
export function needs(system) {
  const root = system.root
  const start = list(root.provides).map(item => {
    const procedure = procedureOf(item)
    return { procedure, unit: ask(system, root.id, 'provides', procedure, false).unit ?? null }
  })
  const implement = []
  const things = new Map()
  for (const { id, address, step } of stepsOf(system)) {
    const operation = step.operation
    if (!operation) continue
    const units = executorsOf(system, id)
    implement.push({ address, units, definition: operation.definition ?? null, repeatable: operation.repeatable === true })
    for (const word of ['retrieves', 'stores']) {
      for (const [name, schema] of Object.entries(operation[word] ?? {})) {
        for (const unit of units) {
          const key = `${unit} ${name}`
          if (!things.has(key)) things.set(key, { unit, name, schema, retrieved: [], stored: [] })
          things.get(key)[word === 'stores' ? 'stored' : 'retrieved'].push(address)
        }
      }
    }
  }
  // A thing that no operation stores must be given from outside: it is a setting.
  const keep = [...things.values()].map(thing => ({ ...thing, given: thing.stored.length === 0 }))
  return {
    start,
    implement,
    keep,
    give: list(root.depends).map(procedureOf),
    hear: list(root.triggers).map(procedureOf)
  }
}

// Every step that routes: where the procedure goes one way or another.
export function decisions(system) {
  const found = []
  for (const [id, procedure] of system.procedures) {
    const steps = procedure.steps ?? {}
    const keys = Object.keys(steps)
    const after = key => {
      const seen = new Set()
      const go = from => {
        for (const next of [...list(steps[from]?.redirects), ...(steps[from]?.error ? [steps[from].error] : [])]) {
          if (!seen.has(next)) { seen.add(next); go(next) }
        }
      }
      go(key)
      return seen
    }
    const touches = (one, other) => one === other || one.startsWith(`${other}/`) || other.startsWith(`${one}/`)
    for (const [key, step] of Object.entries(steps)) {
      if (list(step.redirects).length < 2) continue
      const units = executorsOf(system, id)
      const knows = Object.entries(step.reads ?? {}).map(([name, place]) => {
        if (!place.startsWith('/data')) return { name, place, from: [{ given: place.split('/')[1] }] }
        const from = keys
          .filter(other => Object.values(steps[other].writes ?? {}).some(target => touches(target, place)) && after(other).has(key))
          .map(other => {
            const source = steps[other]
            const origin = { step: `${id}.${other}`, definition: source.definition ?? null }
            if (source.operation) origin.operation = source.operation.definition ?? null
            const called = callsOf(source)
            if (called.length) {
              origin.calls = called
              origin.units = [...new Set(units.flatMap(unit => called.map(one => ask(system, unit, 'depends', one, true).unit ?? null)))]
            }
            return origin
          })
        return { name, place, from }
      })
      found.push({
        address: `${id}.${key}`,
        units,
        definition: step.definition ?? null,
        rule: step.operation?.definition ?? null,
        details: step.operation?.details ?? null,
        outcomes: [...step.redirects],
        knows,
        kept: Object.keys(step.operation?.retrieves ?? {}) // what the unit keeps and the decision is taken on
      })
    }
  }
  return found
}

// The operation of a step, complete: what its implementer receives.
export function operation(system, address) {
  const entry = stepsOf(system).find(one => one.address === address)
  const written = entry?.step.operation
  if (!written) return null
  const { step, procedure, key } = entry
  const complete = {
    id: written.id ?? `${address}.operation`,
    name: written.name ?? `${step.name ?? `${procedure.name} ${key}`} operation`,
    definition: written.definition
  }
  if (written.details) complete.details = written.details
  const receives = written.receives ?? step.passes
  if (receives) complete.receives = receives
  if (written.returns) complete.returns = written.returns
  else if (list(step.redirects).length > 1) complete.returns = { enum: [...step.redirects] }
  else if (step.expects) complete.returns = step.expects
  for (const word of ['retrieves', 'stores']) if (written[word]) complete[word] = written[word]
  if (written.repeatable) complete.repeatable = true
  return complete
}

// What a document says, without its words: the part another implementation
// must derive the same way. The examples keep it in expected.json.
export function summary(system) {
  const need = needs(system)
  return {
    start: need.start.map(one => ({ procedure: one.procedure, unit: one.unit })),
    implement: need.implement.map(one => one.address),
    repeatable: need.implement.filter(one => one.repeatable).map(one => one.address),
    keep: need.keep.map(one => ({ unit: one.unit, name: one.name, given: one.given })),
    give: need.give,
    hear: need.hear,
    decisions: decisions(system).map(one => ({
      address: one.address,
      units: one.units,
      outcomes: one.outcomes,
      knows: one.knows.map(known => ({ place: known.place, from: known.from.map(from => from.given ? `given in ${from.given}` : from.step) })),
      kept: one.kept
    }))
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv[2]
  if (!file) {
    console.error('USAGE node tools/v2/describe.mjs <document>')
    process.exit(2)
  }
  const system = readSystem(file)
  if (process.argv[3]) {
    const complete = operation(system, process.argv[3])
    if (!complete) {
      console.error(`NO_OPERATION ${process.argv[3]} is not a step with an operation`)
      process.exit(1)
    }
    process.stdout.write(stringify(complete, { lineWidth: 0 }))
    process.exit(0)
  }
  const name = id => system.units.get(id)?.name ?? id
  const need = needs(system)
  console.log(`What ${system.root.name} needs from the place where it runs`)
  for (const one of need.start) console.log(`  to start      ${one.procedure}, executed by ${name(one.unit)}`)
  console.log(`  to implement  ${need.implement.length} operations, ${need.implement.filter(one => one.repeatable).length} of them repeatable`)
  for (const one of need.keep) console.log(`  to keep       ${one.name} for ${name(one.unit)}${one.given ? '. No operation stores it: it must be given' : ''}`)
  for (const one of need.give) console.log(`  to give       ${one}`)
  for (const one of need.hear) console.log(`  may hear      ${one}`)
  console.log('\nDecisions')
  for (const one of decisions(system)) {
    console.log(`  ${one.address}  (${one.units.map(name).join(', ')})`)
    console.log(`    ${one.definition}`)
    console.log(`    rule      ${one.rule}`)
    console.log(`    outcomes  ${one.outcomes.join(', ')}`)
    for (const known of one.knows) {
      const origin = known.from.map(from => from.given ? `given in ${from.given}`
        : from.calls ? `${from.step} calls ${from.calls.join(', ')} (${from.units.map(name).join(', ') || 'no unit of the document'})`
        : from.operation ? `${from.step}: ${from.operation}`
        : from.step).join('; ')
      console.log(`    knows     ${known.name} at ${known.place}, from ${origin || 'nowhere'}`)
    }
    for (const kept of one.kept) {
      const thing = need.keep.find(thing => thing.name === kept && one.units.includes(thing.unit))
      console.log(`    knows     ${kept}, kept by ${name(thing.unit)}${thing.given ? '. No operation stores it: it must be given' : ''}`)
    }
  }
}
