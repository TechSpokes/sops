// Offline model for one external write. Host events are trusted, ordered observations.
// Persist the returned state (including pending work) before exposing any delivery.
export function begin(execution, effect) {
  if (![execution, effect].every(x => typeof x === 'string' && x.length)) throw Error('INVALID_ID')
  return { execution, effect, version: 0, attempt: 0, phase: 'pending', deliveries: [] }
}

export function transition(current, event) {
  if (event.execution !== current.execution || event.effect !== current.effect) throw Error('WRONG_EFFECT')
  const state = structuredClone(current)
  const effects = []
  const advance = phase => {
    if (!Number.isSafeInteger(state.version + 1)) throw Error('VERSION_LIMIT')
    state.phase = phase
    state.version++
    return { state, effects }
  }
  if (event.kind === 'cancel') {
    if (state.cancelRequested || state.phase === 'completed') return { state, effects }
    state.cancelRequested = true
    // A committed claim may already have reached the remote service.
    return advance(state.phase === 'pending' ? 'cancelled' : 'uncertain')
  }
  if (event.kind === 'claim') {
    if (state.phase !== 'pending') throw Error('NOT_PENDING')
    if (typeof event.delivery !== 'string' || !event.delivery || state.deliveries.includes(event.delivery)) {
      throw Error('INVALID_DELIVERY')
    }
    state.deliveries.push(event.delivery)
    state.attempt++
    effects.push({ execution: state.execution, effect: state.effect,
      attempt: state.attempt, delivery: event.delivery })
    return advance('claimed')
  }

  if (!state.attempt || event.attempt !== state.attempt || event.delivery !== state.deliveries.at(-1)) {
    throw Error('STALE_OBSERVATION')
  }
  if (event.kind === 'unknown' && state.phase === 'claimed') return advance('uncertain')
  if (event.kind === 'unknown' && state.phase === 'uncertain') return { state, effects }
  if (event.kind === 'confirmed' && ['claimed','uncertain'].includes(state.phase)) {
    if (typeof event.receipt !== 'string' || !event.receipt) throw Error('INVALID_RECEIPT')
    state.receipt = event.receipt
    return advance('completed')
  }
  if (event.kind === 'confirmed' && state.phase === 'completed' && event.receipt === state.receipt) {
    return { state, effects }
  }
  // The host must fence the existing claimant before attesting non-execution.
  if (event.kind === 'fencedNotStarted' && state.phase === 'uncertain') {
    return advance(state.cancelRequested ? 'cancelled' : 'pending')
  }
  throw Error('INVALID_TRANSITION')
}

// Single-process substitute for a storage port with an atomic version comparison.
export function memoryStore(snapshot, reduce = transition) {
  let current = structuredClone(snapshot)
  return {
    read: () => structuredClone(current),
    commit(version, event) {
      if (current.version !== version) throw Error('VERSION_CONFLICT')
      const next = reduce(current, event)
      current = next.state
      return next.effects
    }
  }
}
