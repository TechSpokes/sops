import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { begin, transition } from './recovery.mjs'

const identifier = value => typeof value === 'string' && value.length > 0
const unchanged = state => ({ state, effects: [] })
function commit(state, effects = []) {
  if (!Number.isSafeInteger(state.version + 1)) throw Error('VERSION_LIMIT')
  state.version++
  return { state, effects }
}

export function beginJoin(execution, join, keys) {
  if (!identifier(execution) || !identifier(join) || !Array.isArray(keys) ||
      !Array.from(keys).every(identifier) || new Set(keys).size !== keys.length) throw Error('INVALID_JOIN')
  const state = { execution, join, keys: [...keys], version: 0, arrivals: {}, cancelled: false }
  if (!keys.length) state.continuation = continuation(state)
  return state
}

// One join occurrence per execution-scoped ID, even across process restarts.
function continuation(state) {
  return begin(state.execution, JSON.stringify(['join', state.join]))
}

export function joinTransition(current, event) {
  const state = structuredClone(current)
  if (event.execution !== state.execution || event.join !== state.join) throw Error('WRONG_JOIN')
  if (event.kind === 'cancel') {
    if (state.cancelled || state.continuation?.phase === 'completed') return unchanged(state)
    state.cancelled = true
    if (state.continuation) {
      state.continuation = transition(state.continuation, {
        execution: state.execution, effect: state.continuation.effect, kind: 'cancel'
      }).state
    }
    return commit(state)
  }
  if (event.kind === 'continuation') {
    if (!state.continuation) throw Error('INCOMPLETE')
    const next = transition(state.continuation, event.observation)
    if (next.state.version === state.continuation.version) return unchanged(state)
    state.continuation = next.state
    return commit(state, next.effects)
  }
  if (event.kind !== 'arrive' || !state.keys.includes(event.key) || !identifier(event.receipt)) {
    throw Error('INVALID_ARRIVAL')
  }
  if (Object.hasOwn(state.arrivals, event.key)) {
    if (state.arrivals[event.key] !== event.receipt) throw Error('CONFLICTING_RECEIPT')
    return unchanged(state)
  }
  if (state.cancelled) throw Error('CANCELLED')
  // Define a data property even when a member is named "__proto__".
  Object.defineProperty(state.arrivals, event.key, { value: event.receipt, enumerable: true })
  if (Object.keys(state.arrivals).length === state.keys.length) state.continuation = continuation(state)
  return commit(state)
}

export function beginPublication(execution, artifact, published = null) {
  if (!identifier(execution) || !identifier(artifact)) throw Error('INVALID_ID')
  if (published !== null && (!Number.isSafeInteger(published.revision) || published.revision < 1 ||
      typeof published.digest !== 'string' || !/^[a-f0-9]{64}$/.test(published.digest))) throw Error('INVALID_REVISION')
  return { execution, artifact, version: 0, published: structuredClone(published),
    highWater: published?.revision ?? 0, candidate: null, approval: null, cancelled: false }
}

function digest(bytes) {
  if (!(bytes instanceof Uint8Array)) throw Error('INVALID_BYTES')
  return createHash('sha256').update(bytes).digest('hex')
}

// The host supplies immutable staged bytes and authenticates approvers. The
// publication commit switches only the visible descriptor, never external bytes.
export function publicationTransition(current, event) {
  if (event.execution !== current.execution || event.artifact !== current.artifact) throw Error('WRONG_ARTIFACT')
  const state = structuredClone(current)
  if (state.cancelled) {
    if (event.kind === 'cancel') return unchanged(state)
    throw Error('CANCELLED')
  }
  if (event.kind === 'cancel') {
    state.cancelled = true
    state.candidate = state.approval = null
    return commit(state)
  }
  if (event.kind === 'stage') {
    if (!Number.isSafeInteger(event.revision) || event.revision <= state.highWater) throw Error('STALE_REVISION')
    state.highWater = event.revision
    state.candidate = { revision: event.revision, digest: digest(event.bytes) }
    state.approval = null
    return commit(state)
  }
  if (!state.candidate || !isDeepStrictEqual(state.candidate, event.candidate)) throw Error('STALE_CANDIDATE')
  if (event.kind === 'approve') {
    if (!identifier(event.approval) || !identifier(event.actor)) throw Error('INVALID_APPROVAL')
    const approval = { id: event.approval, actor: event.actor, ...state.candidate }
    if (state.approval) {
      if (!isDeepStrictEqual(approval, state.approval)) throw Error('APPROVAL_CONFLICT')
      return unchanged(state)
    }
    state.approval = approval
    return commit(state)
  }
  if (event.kind !== 'publish') throw Error('INVALID_TRANSITION')
  if (!state.approval || event.approval !== state.approval.id) throw Error('APPROVAL_REQUIRED')
  if (digest(event.bytes) !== state.candidate.digest) throw Error('CONTENT_CHANGED')
  state.published = { ...state.candidate, approval: state.approval }
  state.candidate = state.approval = null
  return commit(state)
}
