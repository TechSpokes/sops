// Functions below represent deterministic host operations, never authored source code.
export function flattenOne(groups) {
  if (!Array.isArray(groups) || !Array.from(groups).every(Array.isArray)) throw Error('EXPECTED_LISTS')
  return structuredClone(groups.flat(1))
}

function checked(value, accepts) {
  if (!accepts(value)) throw Error('INVALID_STATE')
  return structuredClone(value)
}

export function reduceOrdered(items, seed, combine, accepts) {
  if (!Array.isArray(items)) throw Error('EXPECTED_LIST')
  let state = checked(seed, accepts)
  for (const [index, item] of structuredClone(items).entries()) {
    state = checked(combine(state, item, index), accepts)
  }
  return state
}

export function loop(initial, { maxIterations, done, step, accepts }) {
  if (!Number.isSafeInteger(maxIterations) || maxIterations < 0) throw Error('INVALID_BOUND')
  let state = checked(initial, accepts)
  for (let iterations = 0; ; iterations++) {
    const complete = done(structuredClone(state))
    if (typeof complete !== 'boolean') throw Error('INVALID_PREDICATE')
    if (complete) return { kind: 'success', state, iterations }
    if (iterations === maxIterations) return { kind: 'exhausted', state, iterations }
    state = checked(step(state, iterations), accepts)
  }
}
