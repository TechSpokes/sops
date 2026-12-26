import { isDeepStrictEqual } from 'node:util'

const tagged = (kind, fields) => ({
  type: 'object', additionalProperties: false, required: ['kind', ...Object.keys(fields)],
  properties: { kind: { const: kind }, ...fields }
})

function shape(binding, mode) {
  const { output, errors } = structuredClone(binding.spec)
  if (mode === 'requireAll') return output
  const reason = { enum: ['cancel', 'deadline'] }
  return { oneOf: [
    tagged('success', { value: output }),
    ...Object.entries(errors).map(([code, value]) => tagged('error', { code: { const: code }, value })),
    tagged('cancelled', { reason }),
    tagged('unresolved', { reason: { enum: [...reason.enum, 'unknown'] } })
  ] }
}

export function createMap(binding, input, options) {
  const { keys, failureMode = 'requireAll' } = options
  if (!Array.isArray(input) || (keys !== undefined &&
      (!Array.isArray(keys) || keys.length !== input.length))) throw Error('INVALID_MEMBERS')
  const members = Array.from(input, (item, i) => {
    const key = keys === undefined ? i : keys[i]
    if (keys !== undefined && (typeof key !== 'string' || !key)) throw Error('INVALID_KEY')
    return { key, item, binding }
  })
  return {
    ...schedule(members, options, values => values),
    outputSchema: { type: 'array', items: shape(binding, failureMode) }
  }
}

export function createParallel(branches, options) {
  const names = Object.keys(branches).sort()
  if (!names.length || names.some(k => !/^[a-z][a-zA-Z0-9]*$/.test(k))) throw Error('INVALID_BRANCH')
  const members = names.map(key => ({ ...branches[key], key }))
  const named = values => Object.fromEntries(names.map((name, i) => [name, values[i]]))
  return {
    ...schedule(members, options, named),
    outputSchema: { type: 'object', required: names, additionalProperties: false,
      properties: named(members.map(m => shape(m.binding, options.failureMode ?? 'requireAll'))) }
  }
}

// The host orders observations and stop signals. The model never reads a clock.
function schedule(members, { scope, maxConcurrency = 1, maxAttempts = 1, failureMode = 'requireAll' }, join) {
  if (!Array.isArray(scope) || !scope.length || !Array.from(scope).every(k =>
    (typeof k === 'string' && k) || (Number.isSafeInteger(k) && k >= 0))) throw Error('INVALID_SCOPE')
  if (![maxConcurrency, maxAttempts].every(n => Number.isSafeInteger(n) && n > 0)) throw Error('INVALID_LIMIT')
  if (!['requireAll', 'collect'].includes(failureMode)) throw Error('INVALID_MODE')
  const rows = new Map()
  const queue = []
  let cursor = 0
  let running = 0
  let stopped
  for (const { key, item, binding } of members) {
    if (!binding.acceptsInput(item)) throw Error('INVALID_ITEM ' + key)
    const id = JSON.stringify([...scope, key])
    if (rows.has(id)) throw Error('DUPLICATE_KEY')
    const row = { id, item: structuredClone(item), binding, attempt: 0, state: 'pending' }
    rows.set(id, row)
    queue.push(row)
  }

  function dispatch() {
    const work = []
    while (!stopped && running < maxConcurrency && cursor < queue.length) {
      const row = queue[cursor++]
      row.state = 'running'
      running++
      work.push({ id: row.id, attempt: ++row.attempt, item: structuredClone(row.item) })
    }
    return work
  }

  function observe({ id, attempt, outcome }) {
    const row = rows.get(id)
    if (!row) throw Error('UNKNOWN_MEMBER')
    if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > row.attempt) throw Error('BAD_ATTEMPT')
    if (attempt < row.attempt) return 'stale'
    if (row.state === 'closed') return 'late'
    if (row.state !== 'running') {
      if (isDeepStrictEqual(outcome, row.last)) return 'duplicate'
      throw Error('CONFLICT')
    }
    const last = structuredClone(outcome)
    if (last?.kind === 'success' && row.binding.acceptsOutput(last.value)) {
      row.state = 'succeeded'
      row.result = { kind: 'success', value: last.value }
    } else if (last?.kind === 'unresolved') {
      row.state = 'failed'
      row.result = { kind: 'unresolved', reason: 'unknown' }
    } else if (last?.kind === 'error' && typeof last.code === 'string' &&
        row.binding.acceptsError(last.code, last.value)) {
      if (!stopped && last.retryable === true && last.effect === 'notStarted' && attempt < maxAttempts) {
        row.state = 'pending'
        queue.push(row)
      } else {
        row.state = 'failed'
        row.result = last.effect === 'unknown'
          ? { kind: 'unresolved', reason: 'unknown' }
          : { kind: 'error', code: last.code, value: last.value }
      }
    } else throw Error('INVALID_OUTCOME')
    if (row.state === 'failed' && failureMode === 'requireAll') stopped ??= 'MAP_FAILED'
    running--
    row.last = last
    return row.state
  }

  function stop(reason) {
    if (!['cancel', 'deadline'].includes(reason)) throw Error('INVALID_STOP')
    if (stopped || (!running && cursor === queue.length)) return false
    stopped = reason === 'cancel' ? 'MAP_CANCELLED' : 'MAP_DEADLINE'
    for (const row of rows.values()) {
      if (row.result) continue
      row.result = { kind: row.state === 'running' ? 'unresolved' : 'cancelled', reason }
      row.state = 'closed'
    }
    return true
  }

  function result() {
    if (stopped && failureMode === 'requireAll') throw Error(stopped)
    return join(Array.from(rows.values(), row => {
      if (!row.result) throw Error('INCOMPLETE')
      return structuredClone(failureMode === 'collect' ? row.result : row.result.value)
    }))
  }
  return { dispatch, observe, stop, result }
}
