// A small engine for documents of version 2.0.0. It follows the steps as
// the pages in docs/v2 say, with the implementations its caller gives.
//
// It shows what a document means. It is not an engine for production: what
// the units keep lives in memory, and nothing survives a crash.
//
// The engine has no clock and no random source. The caller gives the ids,
// the time and the timer when it wants them.
import { ask, declares, list } from './read.mjs'
import { createSchemas } from './schemas.mjs'

class Failure extends Error {
  constructor(error) {
    super(error.title)
    this.error = error
  }
}
const fail = (type, instance, title, errors = []) => new Failure({ type, title, instance, errors })

const parts = place => place.split('/').slice(1).map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'))
const get = (object, place) => parts(place).reduce((value, key) => value?.[key], object)
const set = (object, place, value) => {
  const keys = parts(place)
  const last = keys.pop()
  keys.reduce((target, key) => (target[key] ??= {}), object)[last] = value
}

// Runs one function per item, a given number at a time. The results keep the order of the items.
// Nothing more is asked for once one has failed, or once the step has gone on without the answers.
async function pool(items, concurrency, gone, run) {
  const results = new Array(items.length)
  let next = 0
  let failed = false
  const worker = async () => {
    while (next < items.length && !failed && !gone.now) {
      const index = next++
      try { results[index] = await run(items[index], index) } catch (failure) { failed = true; throw failure }
    }
  }
  const size = concurrency === 0 ? items.length : Math.min(concurrency, items.length)
  await Promise.all(Array.from({ length: size }, worker))
  return results
}

export function createEngine(system, host = {}) {
  const schemas = host.schemas ?? createSchemas()
  const implementations = host.implementations ?? {} // address of a step -> the code of its operation
  const kept = host.kept ?? {}                       // id of a unit -> name -> what the unit keeps
  const outside = host.outside ?? {}                 // procedures the root asks its outside for
  const attempts = host.attempts ?? 1                // how many times a repeatable operation may be asked
  const { timer, now } = host                        // a promise for a duration, and the time, when given
  let count = 0
  const id = host.id ?? (kind => `${kind}-${++count}`)
  const log = []
  const triggered = []
  const busy = new Map()
  const file = system.file

  const open = (run, parent, name, unit) => {
    const entry = { trace_id: run, span_id: id('span') }
    if (parent) entry.parent_span_id = parent
    entry.name = name
    if (now) entry.start_time = now()
    entry.status = { code: 'unset' }
    entry.resource = { unit }
    log.push(entry)
    return entry
  }
  const close = (entry, failure) => {
    if (now) entry.end_time = now()
    entry.status = failure ? { code: 'error', description: failure.error.title } : { code: 'ok' }
  }

  // Operations of one unit that store are executed one at a time. A turn ends
  // when the operation has answered, or when its step has gone on without it.
  const turn = async (unit, gone) => {
    const before = busy.get(unit) ?? Promise.resolve()
    let release
    busy.set(unit, new Promise(resolve => { release = resolve }))
    await before
    gone.then.push(release)
    return release
  }

  async function enter(procedureId, unit, authority, parameters, run, parent) {
    const procedure = system.procedures.get(procedureId)
    const entry = open(run, parent, procedureId, unit)
    const context = { authority, parameters, data: {}, meta: { run, execution: entry.span_id, errors: [] } }
    try {
      if (!procedure) throw fail('work', procedureId, 'The procedure is written out nowhere in this root')
      const schema = procedure.context?.schema
      if (schema) {
        // On entry only what the caller gives is checked. data is still being built.
        const wrong = schemas.problems(schema, file, context).filter(problem => !/^#\/data(\/|$)/.test(problem.pointer))
        if (wrong.length) throw fail('input', procedureId, 'What was given is not accepted', wrong)
      }
      let key = 'start'
      for (;;) {
        const step = procedure.steps[key]
        const address = `${procedureId}.${key}`
        context.meta.step = key
        if (key === 'end') {
          const wrong = schema ? schemas.problems(schema, file, context) : []
          if (wrong.length) throw fail('output', address, 'The context does not match its schema', wrong)
          close(entry)
          return context
        }
        if (key === 'error') throw new Failure(context.meta.errors.at(-1))
        const span = open(run, entry.span_id, address, unit)
        try {
          key = await execute(step, address, context, unit, span)
          close(span)
        } catch (failure) {
          if (!(failure instanceof Failure)) throw failure
          close(span, failure)
          context.meta.errors.push(failure.error)
          key = step.error ?? 'error'
        }
      }
    } catch (failure) {
      if (failure instanceof Failure) close(entry, failure)
      throw failure
    }
  }

  async function execute(step, address, context, unit, span) {
    const redirects = list(step.redirects)
    const routes = redirects.length > 1
    const gone = { now: false, then: [] } // the step has taken its error exit: what comes back later is not used
    const passed = {}
    for (const [name, place] of Object.entries(step.reads ?? {})) {
      const value = get(context, place)
      if (value !== undefined) passed[name] = value // a place that holds nothing: nothing is passed for that name
    }

    let back
    if (step.each) {
      const name = Object.keys(step.reads).find(key => step.reads[key] === step.each)
      const items = passed[name]
      if (!Array.isArray(items)) throw fail('input', address, 'The place named by each does not hold a list', [{ pointer: `#/${name}`, detail: 'must be array' }])
      const calls = items.map(item => ({ ...passed, [name]: item }))
      if (step.passes) {
        // Every item is checked before the first call, and the error lists every item that is wrong.
        const wrong = calls.flatMap((one, index) => schemas.problems(step.passes, file, one)
          .map(problem => ({ pointer: `#/${index}${problem.pointer.slice(1)}`, detail: problem.detail })))
        if (wrong.length) throw fail('input', address, 'What the step passes does not match passes', wrong)
      }
      const results = await limited(pool(calls, step.concurrency ?? 1, gone, one => once(one, false)), step, address, gone)
      back = {}
      for (const member of Object.keys(step.writes ?? {})) back[member] = results.map(result => result?.[member] ?? null)
    } else {
      if (step.passes) {
        const wrong = schemas.problems(step.passes, file, passed)
        if (wrong.length) throw fail('input', address, 'What the step passes does not match passes', wrong)
      }
      back = await limited(once(passed, routes), step, address, gone)
    }

    if (step.triggers) return redirects[0]
    if (routes) {
      for (const place of Object.values(step.writes ?? {})) set(context, place, back)
      return back
    }
    for (const [name, place] of Object.entries(step.writes ?? {})) {
      if (back?.[name] !== undefined) set(context, place, back[name]) // a member that did not come back is not written
    }
    return redirects[0]

    // Asks for the work of the step once, and checks what comes back.
    async function once(data, route) {
      let result = data
      if (step.triggers) return trigger(data)
      if (step.calls) result = await call(data)
      else if (step.operation) result = await operate(data)
      if (route) {
        if (!redirects.includes(result)) {
          throw fail('output', address, 'What came back is not one of the landing points',
            [{ pointer: '#', detail: `came back: ${JSON.stringify(result)}. Allowed: ${redirects.join(', ')}` }])
        }
        return result
      }
      if (step.expects) {
        const wrong = schemas.problems(step.expects, file, result)
        if (wrong.length) throw fail('output', address, 'What came back does not match expects', wrong)
      }
      return result
    }

    function trigger(data) {
      const target = ask(system, unit, 'triggers', step.triggers, true)
      if (target.failed) throw fail('work', address, `No unit executes ${step.triggers}`)
      // A triggered procedure belongs to the same run. It receives the authority of the step that triggered it.
      triggered.push({ procedure: step.triggers, target, authority: context.authority, parameters: data, run: context.meta.run, parent: span.span_id })
    }

    async function call(data) {
      const procedures = typeof step.calls === 'string' ? [step.calls] : step.calls
      const results = await pool(procedures, Array.isArray(step.calls) ? step.concurrency ?? 1 : 1, gone, async procedure => {
        const target = ask(system, unit, 'depends', procedure, true)
        if (target.unit) return (await enter(procedure, target.unit, context.authority, data, context.meta.run, span.span_id)).data
        if (target.outside && outside[procedure]) {
          try { return await outside[procedure](data, { authority: context.authority, run: context.meta.run }) } catch (cause) {
            throw fail('work', address, `${procedure} failed outside this root`, [{ pointer: '#', detail: cause.message }])
          }
        }
        throw fail('work', address, target.outside ? `${procedure} is unresolved in this root, and nothing was given for it` : `No unit executes ${procedure}`)
      })
      if (!Array.isArray(step.calls)) return results[0]
      const together = {}
      for (const [index, result] of results.entries()) {
        for (const [member, value] of Object.entries(result ?? {})) {
          if (member in together) throw fail('output', address, 'Two procedures returned the same member', [{ pointer: `#/${member}`, detail: `returned again by ${procedures[index]}` }])
          together[member] = value
        }
      }
      return together
    }

    async function operate(data) {
      const operation = step.operation
      const implementation = implementations[address]
      if (!implementation) throw fail('work', address, 'No implementation is hooked on this step')
      const release = operation.stores ? await turn(unit, gone) : null
      try {
        if (gone.now) throw fail('work', address, 'The step has gone on')
        const mine = (kept[unit] ??= {})
        const retrieved = {}
        for (const name of Object.keys(operation.retrieves ?? {})) {
          if (mine[name] !== undefined) retrieved[name] = structuredClone(mine[name])
        }
        let answer
        for (let attempt = 1; ; attempt++) {
          try {
            answer = await implementation(data, retrieved)
            break
          } catch (cause) {
            // Only an operation that says it is repeatable is asked again.
            if (operation.repeatable && attempt < attempts && !gone.now) continue
            throw fail('work', address, 'The operation failed', [{ pointer: '#', detail: cause.message }])
          }
        }
        if (!operation.stores) return answer
        if (answer === null || typeof answer !== 'object' || !('returns' in answer)) {
          throw fail('output', address, 'An operation that stores answers with `returns` and `stores`')
        }
        if (gone.now) return answer.returns // nothing is kept from an answer that comes too late
        const wrong = []
        for (const [name, schema] of Object.entries(operation.stores)) {
          const value = answer.stores?.[name]
          if (value === undefined) continue // nothing came back for this name: what is kept stays as it is
          wrong.push(...schemas.problems(schema, file, value).map(problem => ({ pointer: `#/stores/${name}${problem.pointer.slice(1)}`, detail: problem.detail })))
        }
        if (wrong.length) throw fail('output', address, 'What the operation stores does not match its schema', wrong)
        for (const name of Object.keys(operation.stores)) {
          if (answer.stores?.[name] !== undefined) mine[name] = structuredClone(answer.stores[name])
        }
        return answer.returns
      } finally {
        release?.()
      }
    }
  }

  // The step waits no longer than `within`. The work is not undone, and an answer that comes later is not used.
  async function limited(work, step, address, gone) {
    work.catch(() => {})
    const waits = [work]
    if (step.within && timer) waits.push(timer(step.within).then(() => { throw fail('time', address, 'No answer came within the limit', [{ pointer: '#', detail: `within ${step.within}` }]) }))
    try { return await Promise.race(waits) } catch (failure) {
      gone.now = true
      gone.then.forEach(release => release())
      throw failure
    }
  }

  // Asks the root for a procedure it provides. This is how a run starts.
  async function start(procedure, { authority, parameters = {}, run = id('run') } = {}) {
    if (!declares(system.root, 'provides', procedure)) throw new Error(`NOT_PROVIDED ${system.root.id} does not provide ${procedure}`)
    const target = ask(system, system.root.id, 'provides', procedure, false)
    if (!target.unit) throw new Error(`NOT_PROVIDED no unit executes ${procedure}`)
    try {
      const context = await enter(procedure, target.unit, authority, parameters, run, null)
      return { run, data: context.data, context }
    } catch (failure) {
      if (!(failure instanceof Failure)) throw failure
      return { run, error: failure.error }
    }
  }

  // Executes what was triggered, in the order it was triggered, until nothing is left.
  // An error in a triggered procedure reaches nobody. It is in the log.
  async function settle() {
    let executed = 0
    while (triggered.length) {
      const { procedure, target, authority, parameters, run, parent } = triggered.shift()
      executed++
      try {
        if (target.unit) await enter(procedure, target.unit, authority, parameters, run, parent)
        else if (outside[procedure]) await outside[procedure](parameters, { authority, run })
      } catch (failure) {
        if (!(failure instanceof Failure)) throw failure
      }
    }
    return executed
  }

  return { start, settle, log, kept }
}
