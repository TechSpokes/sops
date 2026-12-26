import { isDeepStrictEqual } from 'node:util'

// Offline reference model. The caller records dispatches and supplies correlated
// observations. A failed delivery never implies that an effect is safe to retry.
export function createMap(binding, input, { scope, keys, maxConcurrency = 1, maxAttempts = 1 }) {
  if (!Array.isArray(scope) || !scope.length || !scope.every(k => typeof k === 'string' && k)) {
    throw Error('INVALID_SCOPE')
  }
  if (![maxConcurrency, maxAttempts].every(n => Number.isSafeInteger(n) && n > 0)) throw Error('INVALID_LIMIT')
  if (!Array.isArray(input) || (keys !== undefined &&
      (!Array.isArray(keys) || keys.length !== input.length))) throw Error('INVALID_MEMBERS')
  const rows = new Map()
  for (const [index, item] of structuredClone(input).entries()) {
    if (!binding.acceptsInput(item)) throw Error('INVALID_ITEM ' + index)
    const key = keys === undefined ? index : keys[index]
    if (keys !== undefined && (typeof key !== 'string' || !key)) throw Error('INVALID_KEY')
    const id = JSON.stringify([...scope, key])
    if (rows.has(id)) throw Error('DUPLICATE_KEY')
    rows.set(id, { id, item, attempt: 0, state: 'pending' })
  }

  function dispatch() {
    const work = []
    let slots = maxConcurrency
    for (const row of rows.values()) {
      if (row.state === 'failed') return []
      if (row.state === 'running') slots--
    }
    for (const row of rows.values()) {
      if (slots === 0) break
      if (row.state !== 'pending') continue
      row.state = 'running'
      work.push({ id: row.id, attempt: ++row.attempt, item: structuredClone(row.item) })
      slots--
    }
    return work
  }

  function observe({ id, attempt, outcome }) {
    const row = rows.get(id)
    if (!row) throw Error('UNKNOWN_MEMBER')
    if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > row.attempt) throw Error('BAD_ATTEMPT')
    if (attempt < row.attempt) return 'stale'
    if (row.state !== 'running') {
      if (isDeepStrictEqual(outcome, row.last)) return 'duplicate'
      throw Error('CONFLICT')
    }
    if (outcome?.kind === 'success' && binding.acceptsOutput(outcome.value)) {
      row.state = 'succeeded'
    } else if (outcome?.kind === 'error' && typeof outcome.code === 'string' &&
        binding.acceptsError(outcome.code, outcome.value)) {
      // Only a trusted, explicit no-effect observation permits re-dispatch.
      row.state = outcome.retryable === true && outcome.effect === 'notStarted' &&
        attempt < maxAttempts ? 'pending' : 'failed'
    } else throw Error('INVALID_OUTCOME')
    row.last = structuredClone(outcome)
    return row.state
  }

  function result() {
    const all = [...rows.values()]
    if (all.some(row => row.state === 'failed')) throw Error('MAP_FAILED')
    if (all.some(row => row.state !== 'succeeded')) throw Error('INCOMPLETE')
    return all.map(row => structuredClone(row.last.value))
  }

  return { dispatch, observe, result, outputSchema: { type: 'array', items: structuredClone(binding.spec.output) } }
}
