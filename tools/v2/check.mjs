// Reports what is wrong or missing in a document of version 2.0.0.
// The findings are defined in docs/v2/check.md.
//
//   node tools/v2/check.mjs examples/v2/refund/sops.yaml
//
// No network access, clock or random source.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import Ajv2020 from 'ajv/dist/2020.js'
import {
  callsOf, declares, encloses, executes, insideWay, list, procedureOf,
  readSystem, stepsOf, wireFor, written
} from './read.mjs'
import { createSchemas } from './schemas.mjs'
import { createFit, words } from './fit.mjs'

// invalid: the document breaks the format.
// error:   the document is well formed, and something in it cannot work.
// report:  something to look at. The document may be right.
export const LEVELS = {
  MALFORMED: 'invalid',
  DUPLICATE_ID: 'invalid',
  DUPLICATE_NAME: 'invalid',
  PROCEDURE_TWICE: 'invalid',
  WIRE_OUTSIDE: 'invalid',
  WIRE_NOT_PROVIDED: 'invalid',
  WIRE_TWICE: 'invalid',
  MISSING_STEP: 'invalid',
  UNKNOWN_STEP: 'invalid',
  TOO_MUCH_WORK: 'invalid',
  NO_LANDING_POINT: 'invalid',
  CANNOT_ROUTE: 'invalid',
  MISPLACED_KEY: 'invalid',
  UNREAD_LIST: 'invalid',
  WRITES_OUTSIDE_DATA: 'invalid',
  TWO_SHAPES: 'invalid',
  CROSS_BOUNDARY: 'error',
  NOT_PROVIDED: 'error',
  UNKNOWN_SCHEMA: 'error',
  NOTHING_WRITTEN: 'error',
  UNNAMED_PLACE: 'error',
  NOT_PASSED: 'error',
  NOT_RETURNED: 'error',
  DOES_NOT_FIT: 'error',
  NEVER_ENDS: 'error',
  UNNAMED_MEMBER: 'report',
  NOT_ALWAYS_WRITTEN: 'report',
  UNREACHED: 'report',
  UNWRITTEN: 'report',
  ROOT_DEPENDS: 'report',
  UNUSED: 'report',
  UNKNOWN_UNIT: 'error',
  NO_DEFINITION: 'report',
  NO_SCHEMA: 'report'
}

const FORMAT = fileURLToPath(new URL('../../schemas/unit/2.0.0.schema.json', import.meta.url))
const CONCEPT = ['id', 'name', 'definition', 'details', 'schema']
const RETURNS = ['end', 'error']
let shape

export function check(system, schemas = createSchemas()) {
  const findings = []
  const add = (code, at, detail, more) => findings.push({ code, level: LEVELS[code], at, detail, ...more })
  malformed(system.root, add)
  if (findings.length) return findings
  identities(system, add)
  units(system, add)
  procedures(system, schemas, add)
  ways(system, schemas, add)
  const broken = new Set(findings.filter(({ level }) => level === 'invalid').map(({ at }) => at))
  data(system, schemas, broken, add)
  kept(system, schemas, add)
  return findings
}

// A document passes when it has no finding of level invalid or error.
export const passes = findings => !findings.some(finding => finding.level !== 'report')

function malformed(root, add) {
  shape ??= new Ajv2020({ allErrors: true, strict: false }).compile(JSON.parse(readFileSync(FORMAT, 'utf8')))
  if (shape(root)) return
  const seen = new Set()
  // A key is reported as unknown only when nothing below the same place is wrong:
  // one thing wrong inside an item makes the whole item fail to match.
  const deeper = at => shape.errors.some(error => error.keyword !== 'if' && error.instancePath.startsWith(`${at}/`))
  for (const error of shape.errors) {
    if (error.keyword === 'if') continue
    if (error.keyword === 'unevaluatedProperties' && deeper(error.instancePath)) continue
    const detail = error.keyword === 'unevaluatedProperties' ? `unknown key "${error.params.unevaluatedProperty}"`
      : error.keyword === 'additionalProperties' ? `unknown key "${error.params.additionalProperty}"`
      : error.keyword === 'required' ? `"${error.params.missingProperty}" is missing`
      : error.keyword === 'const' ? `must be ${JSON.stringify(error.params.allowedValue)}`
      : error.keyword === 'propertyNames' ? `"${error.params.propertyName}" cannot be the key of a step`
      : error.message
    const at = error.instancePath || '/'
    if (error.keyword === 'pattern' && /\/steps$/.test(at)) continue
    if (error.keyword === 'not' && /\/steps$/.test(at)) continue
    if (!seen.has(`${at} ${detail}`)) add('MALFORMED', at, detail)
    seen.add(`${at} ${detail}`)
  }
}

function identities(system, add) {
  const ids = new Map(), names = new Map(), procedureIds = new Map(), named = new Set()
  const note = thing => {
    if (typeof thing?.id === 'string') ids.set(thing.id, (ids.get(thing.id) ?? 0) + 1)
    if (typeof thing?.name === 'string') names.set(thing.name, (names.get(thing.name) ?? 0) + 1)
  }
  const visit = unit => {
    note(unit)
    for (const relation of ['provides', 'depends', 'triggers']) {
      for (const item of list(unit[relation])) { named.add(procedureOf(item)); if (written(item)) note({ id: item.id, name: item.name }) }
    }
    for (const wire of list(unit.wiring)) { named.add(wire.procedure); note({ id: wire.id, name: wire.name }) }
    for (const item of list(unit.procedures)) {
      named.add(procedureOf(item))
      if (!written(item)) continue
      procedureIds.set(item.id, (procedureIds.get(item.id) ?? 0) + 1)
      note({ name: item.name })
      note(item.context)
      for (const step of Object.values(item.steps)) {
        note(step)
        note(step.operation)
        for (const id of [...callsOf(step), ...(step.triggers ? [step.triggers] : [])]) named.add(id)
      }
    }
    for (const enclosed of list(unit.units)) {
      if (written(enclosed) && '$ref' in enclosed) add('UNKNOWN_UNIT', unit.id, `${unit.id} encloses the unit of ${enclosed.$ref}. No document of this version is there, or it encloses itself.`)
      else if (written(enclosed)) visit(enclosed)
      else add('UNWRITTEN', enclosed, `The unit ${enclosed} is named in ${unit.id} and written out nowhere in this root.`)
    }
  }
  visit(system.root)
  for (const [id, count] of procedureIds) {
    if (count > 1) add('PROCEDURE_TWICE', id, `The procedure ${id} is written out ${count} times. It is written out once, and named by its id everywhere else.`)
    if (ids.has(id)) add('DUPLICATE_ID', id, `The id ${id} is used by a procedure and by another thing.`)
  }
  for (const [id, count] of ids) if (count > 1) add('DUPLICATE_ID', id, `The id ${id} is used ${count} times in this root.`)
  for (const [name, count] of names) if (count > 1) add('DUPLICATE_NAME', name, `The name "${name}" is used ${count} times in this root.`)
  // A procedure the root depends on or triggers is outside by its own word.
  const outside = id => declares(system.root, 'depends', id) || declares(system.root, 'triggers', id)
  for (const id of named) {
    if (!system.procedures.has(id) && !outside(id)) add('UNWRITTEN', id, `The procedure ${id} is named and written out nowhere in this root.`)
  }
}

function units(system, add) {
  const name = id => system.units.get(id)?.name ?? id
  const asked = new Map() // id of a unit -> what its own steps ask for, as "relation procedure"
  for (const { id, step } of stepsOf(system)) {
    for (const unit of system.executors.get(id) ?? []) {
      if (!asked.has(unit)) asked.set(unit, new Set())
      for (const procedure of callsOf(step)) asked.get(unit).add(`depends ${procedure}`)
      if (step.triggers) asked.get(unit).add(`triggers ${step.triggers}`)
    }
  }

  for (const [id, unit] of system.units) {
    const environmentId = system.parent.get(id)
    const environment = environmentId ? system.units.get(environmentId) : null

    const wired = new Set()
    for (const wire of list(unit.wiring)) {
      const at = wire.id ?? `${id} wires ${wire.procedure}`
      if (wired.has(wire.procedure)) add('WIRE_TWICE', at, `${unit.name} has two wires for ${wire.procedure}. An environment has at most one wire for a procedure.`)
      wired.add(wire.procedure)
      if (wire.unit !== id && !encloses(unit, wire.unit)) add('WIRE_OUTSIDE', at, `The wire names ${wire.unit}. That unit is neither ${unit.name} nor enclosed in it.`)
      else if (wire.unit !== id && !declares(system.units.get(wire.unit), 'provides', wire.procedure)) add('WIRE_NOT_PROVIDED', at, `The wire names ${name(wire.unit)}, and ${name(wire.unit)} does not provide ${wire.procedure}.`)
      else if (wire.unit === id && !executes(unit, wire.procedure)) add('WIRE_NOT_PROVIDED', at, `The wire names ${unit.name} itself, and ${unit.name} does not execute ${wire.procedure}.`)
      if (!wire.definition) add('NO_DEFINITION', at, 'The wire has no definition.')
    }

    for (const relation of ['provides', 'depends', 'triggers']) {
      for (const item of list(unit[relation])) {
        const procedure = procedureOf(item)
        const at = item?.id ?? `${id} ${relation} ${procedure}`
        if (!item?.definition) add('NO_DEFINITION', at, 'The interaction has no definition.')
        if (relation === 'provides') {
          if (!wireFor(unit, procedure) && !insideWay(unit, procedure)) add('NOT_PROVIDED', at, `${unit.name} provides ${procedure}. It does not execute it and has no wire for it to a unit inside.`)
          continue
        }
        const used = asked.get(id)?.has(`${relation} ${procedure}`) ||
          list(unit.units).some(enclosed => declares(enclosed, relation, procedure))
        const word = relation === 'depends' ? 'calls' : 'triggers'
        if (!used) add('UNUSED', at, `${unit.name} lists ${procedure} in ${relation}. No step of ${unit.name} ${word} it, and no unit inside asks for it.`)
        if (!environment) {
          if (relation === 'depends' && used) add('ROOT_DEPENDS', at, `${unit.name} is the root and depends on ${procedure}. It is unresolved in this root: whoever runs the system gives it.`)
          continue
        }
        // A wire that is wrong is reported at the wire.
        if (wireFor(environment, procedure) || insideWay(environment, procedure) || declares(environment, relation, procedure)) continue
        const providers = list(environment.units).filter(sibling => written(sibling) && sibling.id !== id && declares(sibling, 'provides', procedure))
        const one = providers.length === 1 ? providers[0] : null
        add('CROSS_BOUNDARY', environmentId,
          `${unit.name} asks for ${procedure}. ${environment.name} has no wire for it, does not execute it, and does not list it in ${relation}.` +
          (one ? ` ${one.name} provides it: a wire to ${one.name} is missing.` : ' No unit inside provides it.'),
          one ? { suggest: { wiring: { procedure, unit: one.id } } } : undefined)
      }
    }
  }

  for (const { id, address, step } of stepsOf(system)) {
    const requests = [...callsOf(step).map(procedure => ['depends', 'calls', procedure]), ...(step.triggers ? [['triggers', 'triggers', step.triggers]] : [])]
    for (const [relation, word, procedure] of requests) {
      for (const unitId of system.executors.get(id) ?? []) {
        const unit = system.units.get(unitId)
        if (wireFor(unit, procedure) || insideWay(unit, procedure) || declares(unit, relation, procedure)) continue
        const other = relation === 'depends' ? 'triggers' : 'depends'
        add('CROSS_BOUNDARY', address,
          `The step ${word} ${procedure}. ${unit.name} does not execute it, has no wire for it to a unit inside, and does not list it in ${relation}.` +
          (declares(unit, other, procedure) ? ` It lists it in ${other}.` : ''))
      }
    }
  }
}

// Why a reference leads to no schema, or null when it leads to one.
function unknown(schemas, reference, file) {
  if (!schemas.locate(reference, file)) return 'and nothing is there.'
  const why = schemas.unusable(reference, file)
  return why ? `and it cannot be used as a schema: ${why}.` : null
}

function procedures(system, schemas, add) {
  const file = system.file
  const known = (reference, at, what) => {
    if (!reference) return false
    const wrong = unknown(schemas, reference, file)
    if (wrong) add('UNKNOWN_SCHEMA', at, `${what} refers to ${reference.$ref}, ${wrong}`)
    return !wrong
  }
  for (const [id, unit] of system.units) {
    known(unit.schema, id, 'The schema of the unit')
    for (const relation of ['provides', 'depends', 'triggers']) for (const item of list(unit[relation])) if (written(item)) known(item.schema, item.id ?? `${id} ${relation} ${item.procedure}`, 'The schema of the interaction')
    for (const wire of list(unit.wiring)) known(wire.schema, wire.id ?? `${id} wires ${wire.procedure}`, 'The schema of the wire')
  }

  for (const [id, procedure] of system.procedures) {
    const steps = procedure.steps
    const keys = Object.keys(steps)
    known(procedure.schema, id, 'The schema of the procedure')
    const context = procedure.context?.schema
    const hasContext = context ? known(context, id, 'The schema of the context') : false
    if (!context) add('NO_SCHEMA', id, 'The procedure has no schema of its context. Nothing says what it accepts and what it gives back.')
    for (const key of ['start', 'end', 'error']) {
      if (!keys.includes(key)) add('MISSING_STEP', id, `The procedure has no \`${key}\` step.`)
    }

    const reached = after(steps, 'start').add('start')
    for (const [key, step] of Object.entries(steps)) {
      const at = `${id}.${key}`
      if (RETURNS.includes(key)) {
        const extra = Object.keys(step).filter(name => !CONCEPT.includes(name))
        if (extra.length) add('MISPLACED_KEY', at, `\`${key}\` returns. It holds no work and no landing point, and it has: ${extra.join(', ')}.`)
        continue
      }
      known(step.schema, at, 'The schema of the step')
      const redirects = list(step.redirects)
      const work = ['operation', 'calls', 'triggers'].filter(name => name in step)
      const routes = redirects.length > 1
      const several = Array.isArray(step.calls)

      if (!step.definition) add('NO_DEFINITION', at, 'The step has no definition.')
      if (step.operation && !step.operation.definition) add('NO_DEFINITION', `${at}.operation`, 'The operation has no definition.')
      if (work.length > 1) add('TOO_MUCH_WORK', at, `The step has ${work.join(' and ')}. A step has at most one of operation, calls and triggers.`)
      if (!redirects.length) add('NO_LANDING_POINT', at, 'The step has no landing point. Nothing says where the procedure goes next.')
      for (const next of redirects) if (!keys.includes(next)) add('UNKNOWN_STEP', at, `The landing point \`${next}\` is not a step of the procedure.`)
      if (step.error && !keys.includes(step.error)) add('UNKNOWN_STEP', at, `The error exit \`${step.error}\` is not a step of the procedure.`)

      if (routes && (!step.operation || step.each)) {
        add('CANNOT_ROUTE', at, `The step has ${redirects.length} landing points and ${step.each ? '`each`' : 'no operation'}. Only one operation, asked once, can return the landing point.`)
      }
      if (routes && step.expects) add('MISPLACED_KEY', at, 'The step routes: what comes back is a landing point. It has `expects`.')
      if (routes && Object.keys(step.writes ?? {}).length > 1) add('MISPLACED_KEY', at, 'The step routes: it may write the landing point at one place. `writes` names several.')
      for (const name of ['expects', 'writes', 'within']) {
        if (step.triggers && name in step) add('MISPLACED_KEY', at, `The step triggers and does not wait: nothing comes back. It has \`${name}\`.`)
      }
      if (!work.length && 'within' in step) add('MISPLACED_KEY', at, 'The step has no work to wait for. It has `within`.')
      if ('concurrency' in step && !step.each && !several) add('MISPLACED_KEY', at, 'The step asks for its work once. It has `concurrency`.')
      if (step.each && several) add('MISPLACED_KEY', at, 'The step has `each` and calls several procedures. With `each`, a step asks for one piece of work.')
      if (step.each && !Object.values(step.reads ?? {}).includes(step.each)) add('UNREAD_LIST', at, `\`each\` names ${step.each}, and the step does not read that place.`)

      for (const [, place] of Object.entries(step.writes ?? {})) {
        if (place !== '/data' && !place.startsWith('/data/')) add('WRITES_OUTSIDE_DATA', at, `The step writes ${place}. A step writes under /data only.`)
      }
      for (const [word, places] of [['reads', step.reads], ['writes', step.writes]]) {
        for (const place of Object.values(places ?? {})) {
          if (hasContext && schemas.named(context, file, place.split('/').slice(1)) === false) {
            add('UNNAMED_PLACE', at, `The step ${word} ${place}. The schema of the context does not name that place.`)
          }
        }
      }
      for (const place of Object.values(step.reads ?? {})) {
        if (place !== '/data' && !place.startsWith('/data/')) continue
        const writers = keys.filter(other => Object.values(steps[other].writes ?? {}).some(target => touches(target, place)))
        if (!writers.length) add('NOTHING_WRITTEN', at, `The step reads ${place}. No step of the procedure writes there.`)
        else if (reached.has(key) && !writers.some(other => after(steps, other).has(key))) add('NOTHING_WRITTEN', at, `The step reads ${place}. Only ${writers.join(', ')} writes there, and cannot run before \`${key}\`.`)
      }

      known(step.passes, at, '`passes`')
      known(step.expects, at, '`expects`')
      // A procedure outside the root has no context written here: only the step that asks says its data.
      const far = [step.calls, step.triggers].flat().filter(asked => typeof asked === 'string')
        .filter(asked => !system.procedures.has(asked) && (declares(system.root, 'depends', asked) || declares(system.root, 'triggers', asked)))
      if (far.length && Object.keys(step.reads ?? {}).length && !step.passes) add('NO_SCHEMA', at, `The step asks for ${far.join(', ')}, outside this root, and has no \`passes\`. Nothing says what is given to it.`)
      if (far.length && Object.keys(step.writes ?? {}).length && !step.expects) add('NO_SCHEMA', at, `The step writes what ${far.join(', ')} gives back, from outside this root, and has no \`expects\`. Nothing says what must come back.`)
      if (step.operation) {
        const operation = step.operation
        known(operation.schema, `${at}.operation`, 'The schema of the operation')
        known(operation.receives, `${at}.operation`, '`receives`')
        known(operation.returns, `${at}.operation`, '`returns`')
        if (Object.keys(step.reads ?? {}).length && !step.passes && !operation.receives) add('NO_SCHEMA', at, 'The step passes data to an operation and has no `passes`. Nothing says what the operation receives.')
        if (!routes && Object.keys(step.writes ?? {}).length && !step.expects && !operation.returns) add('NO_SCHEMA', at, 'The step writes what its operation returns and has no `expects`. Nothing says what must come back.')
      }
    }
  }
}

const touches = (one, other) => one === other || one.startsWith(`${other}/`) || other.startsWith(`${one}/`)
const placeOf = name => `/data/${name.replace(/~/g, '~0').replace(/\//g, '~1')}`
const partsOf = place => place.split('/').slice(1).map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'))
const exits = step => [...list(step?.redirects), ...(step?.error ? [step.error] : [])]
// The steps that can run after a step: its landing points and its error exit, and theirs.
function after(steps, key) {
  const seen = new Set(exits(steps[key]))
  for (const next of seen) exits(steps[next]).forEach(one => seen.add(one))
  return seen
}
const targets = step => [...callsOf(step), ...(step.triggers ? [step.triggers] : [])]

// Where a run can go, and what was surely written when it gets there.
function ways(system, schemas, add) {
  const { required } = createFit(schemas.locate)
  for (const [id, { steps, context }] of system.procedures) {
    const works = ([key]) => !RETURNS.includes(key)
    // A step that is missing is reported by itself. Without it nobody knows the ways.
    if (['start', ...RETURNS].some(key => !(key in steps))) continue
    if (Object.entries(steps).filter(works).some(([, step]) => !list(step.redirects).length || exits(step).some(next => !(next in steps)))) continue

    const reached = after(steps, 'start').add('start')
    for (const [key] of Object.entries(steps).filter(works)) {
      if (!reached.has(key)) add('UNREACHED', `${id}.${key}`, 'No way leads from `start` to the step.')
    }
    const caught = [...reached].filter(key => !RETURNS.includes(key) && !RETURNS.some(last => after(steps, key).has(last)))
    if (!reached.has('end')) add('NEVER_ENDS', id, 'No way leads from `start` to `end`. The procedure can never give a result.')
    else if (caught.length) add('NEVER_ENDS', id, `From ${caught.map(key => `\`${key}\``).join(', ')} no way leads to \`end\` or \`error\`. A run that comes there goes round for ever.`)

    // The places that every way to a step has written. A step that fails writes nothing.
    const sure = new Map([['start', new Set()]])
    const open = ['start']
    while (open.length) {
      const key = open.shift()
      if (RETURNS.includes(key)) continue
      const before = sure.get(key)
      const go = (next, places) => {
        const known = sure.get(next)
        const both = known ? new Set([...known].filter(place => places.has(place))) : places
        if (known && both.size === known.size) return
        sure.set(next, both)
        open.push(next)
      }
      if (steps[key].error) go(steps[key].error, before)
      for (const next of steps[key].redirects) go(next, new Set([...before, ...Object.values(steps[key].writes ?? {})]))
    }
    const writers = place => Object.keys(steps).filter(key => Object.values(steps[key].writes ?? {}).some(target => touches(target, place)))
    const missing = (key, place) => reached.has(key) && writers(place).some(writer => after(steps, writer).has(key)) &&
      ![...sure.get(key)].some(target => touches(target, place))

    for (const [key, step] of Object.entries(steps).filter(works)) {
      const needed = receivers(system, schemas, step).flatMap(({ view }) => required(view))
      for (const [name, place] of Object.entries(step.reads ?? {})) {
        if (needed.includes(name) && place.startsWith('/data/') && missing(key, place)) add('NOT_ALWAYS_WRITTEN', `${id}.${key}`, `The step needs ${place} for \`${name}\`. On some way to the step nothing writes there.`)
      }
    }
    const result = contextPart(system, schemas, context, 'data')
    for (const name of result && reached.has('end') ? required(result) : []) {
      const place = placeOf(name)
      if (!writers(place).length) add('NOTHING_WRITTEN', `${id}.end`, `The context must have ${place} at the end. No step of the procedure writes there.`)
      else if (missing('end', place)) add('NOT_ALWAYS_WRITTEN', `${id}.end`, `The context must have ${place} at the end. On some way to the end nothing writes there.`)
    }
  }
}

const viewOf = (system, schemas, reference) => {
  if (!reference || unknown(schemas, reference, system.file)) return null
  const { node, path } = schemas.locate(reference, system.file)
  return { node, path }
}
// The schema of `parameters` or of `data`, in the schema of a context.
const contextPart = (system, schemas, context, name) => {
  const view = viewOf(system, schemas, context?.schema)
  return view && createFit(schemas.locate).member(view, name) || null
}
// Every schema that what a step passes must match.
const receivers = (system, schemas, step) => [
  { what: '`passes`', view: viewOf(system, schemas, step.passes) },
  { what: '`receives`', view: viewOf(system, schemas, step.operation?.receives) },
  ...targets(step).map(id => ({ what: id, called: true, view: contextPart(system, schemas, system.procedures.get(id)?.context, 'parameters') }))
].filter(({ view }) => view)

// Whether what one side gives is what the other side takes.
function data(system, schemas, broken, add) {
  const { kinds, required, member, items, conflict } = createFit(schemas.locate)
  for (const { procedure, key, step, address } of stepsOf(system)) {
    if (RETURNS.includes(key) || broken.has(address)) continue
    const context = viewOf(system, schemas, procedure.context?.schema)
    const at = place => partsOf(place).reduce((view, name) => view && member(view, name), context)
    const reads = step.reads ?? {}, writes = step.writes ?? {}
    // The first schema is all that says what is there. The others must accept it.
    const fits = (views, said) => {
      const [first, ...others] = views
      for (const [index, one] of views.entries()) {
        for (const other of views.slice(index + 1)) {
          const why = conflict(one, other, one === first)
          if (why) { add('DOES_NOT_FIT', address, `${said}: ${why}.`); return }
        }
      }
    }
    const object = (view, what) => {
      if (kinds(view).includes('object')) return true
      add('DOES_NOT_FIT', address, `${what} asks for ${words(kinds(view))}. What a step passes and gets back is an object with a member for each name.`)
      return false
    }

    // What goes in.
    const takes = receivers(system, schemas, step).filter(({ view, what }) => object(view, what))
    for (const name of new Set(takes.flatMap(({ view }) => required(view)))) {
      if (!(name in reads)) add('NOT_PASSED', address, `${takes.find(({ view }) => required(view).includes(name)).what} needs \`${name}\`, and the step does not read it.`)
    }
    for (const [name, place] of Object.entries(reads)) {
      const answers = takes.map(({ view, called }) => ({ called, view: member(view, name) }))
      const own = answers.filter(({ called }) => !called), asked = answers.filter(({ called }) => called)
      if (own.some(({ view }) => view === false) || (asked.length && asked.every(({ view }) => view === false))) {
        add('UNNAMED_MEMBER', address, `The step passes \`${name}\`. What receives it does not name it.`)
      }
      let source = at(place)
      if (step.each === place && source) {
        if (!kinds(source).includes('array')) { add('DOES_NOT_FIT', address, `\`each\` names ${place}, which is ${words(kinds(source))} and must be a list.`); continue }
        source = items(source)
      }
      if (source) fits([source, ...answers.map(({ view }) => view).filter(Boolean)], `The step passes ${place} as \`${name}\``)
    }

    // What comes back.
    if (step.triggers) continue
    if (list(step.redirects).length > 1) {
      for (const place of Object.values(writes)) {
        const target = at(place)
        for (const outcome of target ? step.redirects : []) {
          const why = conflict({ node: { const: outcome } }, target)
          if (why) add('DOES_NOT_FIT', address, `The landing point \`${outcome}\` is written at ${place}, and does not fit there.`)
        }
      }
      continue
    }
    const answers = [step.expects, step.operation?.returns].map(reference => viewOf(system, schemas, reference)).filter(Boolean)
      .filter(view => object(view, 'What must come back'))
    const called = callsOf(step).map(id => system.procedures.get(id))
    // A name comes back from a procedure when one of its steps writes it, and from no work when it was passed.
    const gives = (one, name) => !one || Object.values(one.steps).some(({ writes }) => Object.values(writes ?? {}).some(place => touches(place, placeOf(name))))
    const comes = name => step.operation || (called.length ? called.some(one => gives(one, name)) : name in reads)
    for (const name of new Set([...Object.keys(writes), ...answers.flatMap(required)])) {
      if (!comes(name)) {
        add('NOT_RETURNED', address, `The step needs \`${name}\` back. ${called.length ? `No step of ${callsOf(step).join(', ')} writes it` : 'The step has no work, and does not read it'}.`)
        continue
      }
      const own = answers.map(view => member(view, name))
      if (name in writes && own.includes(false)) add('UNNAMED_MEMBER', address, `The step writes \`${name}\`. The schema of what comes back does not name it.`)
      const inside = step.operation ? [] : called.length
        ? called.map(one => one && contextPart(system, schemas, one.context, 'data')).map(view => view && member(view, name))
        : [at(reads[name])]
      const views = [...inside, ...own].filter(Boolean)
      let target = name in writes ? at(writes[name]) : null
      if (step.each && target) {
        if (!kinds(target).includes('array')) { add('DOES_NOT_FIT', address, `With \`each\`, ${writes[name]} receives a list. Its schema asks for ${words(kinds(target))}.`); continue }
        target = items(target)
      }
      fits(target ? [...views, target] : views, name in writes ? `The step writes \`${name}\` to ${writes[name]}` : `The step needs \`${name}\` back`)
    }
  }
}

// What a unit keeps is named by its operations. One name is one thing.
function kept(system, schemas, add) {
  const shapes = new Map() // "unit name" -> where its schema is
  for (const { id, address, step } of stepsOf(system)) {
    for (const word of ['retrieves', 'stores']) {
      for (const [name, reference] of Object.entries(step.operation?.[word] ?? {})) {
        const wrong = unknown(schemas, reference, system.file)
        if (wrong) { add('UNKNOWN_SCHEMA', `${address}.operation`, `\`${word}\` gives ${name} the schema ${reference.$ref}, ${wrong}`); continue }
        const target = schemas.locate(reference, system.file)
        for (const unit of system.executors.get(id) ?? []) {
          const where = `${target.path}#${target.pointer}`
          const first = shapes.get(`${unit} ${name}`)
          if (first === undefined) shapes.set(`${unit} ${name}`, where)
          else if (first !== where) add('TWO_SHAPES', `${address}.operation`, `${system.units.get(unit).name} keeps ${name}, and two operations give it two different schemas.`)
        }
      }
    }
  }
}

export function checkFile(file) {
  return check(readSystem(file))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv[2]
  if (!file) {
    console.error('USAGE node tools/v2/check.mjs <document>')
    process.exit(2)
  }
  const findings = checkFile(file)
  for (const finding of findings) console.log(`${finding.code} ${finding.at}\n  ${finding.detail}`)
  const counts = level => findings.filter(finding => finding.level === level).length
  console.log(`${file}: ${counts('invalid')} invalid, ${counts('error')} error, ${counts('report')} to look at`)
  process.exit(passes(findings) ? 0 : 1)
}
