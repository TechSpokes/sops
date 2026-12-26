import { isDeepStrictEqual } from 'node:util'
import { readBinding } from './bindings.mjs'

// Host constructs one inbox per trusted subscription. Event source alone
// cannot authenticate a producer. Retain closed IDs for the inbox lifetime.
export function inbox(report, source, type) {
  if (report.origin.format !== 'asyncapi' || !report.correlation) throw Error('NO_MAPPING')
  if (![source,type].every(x => typeof x === 'string' && x.length)) throw Error('INVALID_SUBSCRIPTION')
  const { section, from } = report.correlation
  const requests = new Map()
  const seen = new Map()
  function expect(key) {
    if (typeof key !== 'string' || !key || requests.has(key)) throw Error('INVALID_REQUEST')
    requests.set(key, 'pending')
  }
  function cancel(key) {
    if (requests.get(key) !== 'pending') throw Error('NOT_PENDING')
    requests.set(key, 'cancelled')
  }
  function receive(event, header = {}) {
    if (event.specversion !== '1.0' || event.type !== type || event.source !== source ||
        typeof event.id !== 'string' || !event.id) throw Error('UNEXPECTED_EVENT')
    const key = readBinding({ from }, section === 'header' ? header : event.data)
    if (!requests.has(key)) throw Error('UNMATCHED_REPLY')
    const identity = JSON.stringify([event.source, event.id])
    const observation = { key, event }
    if (seen.has(identity)) {
      if (!isDeepStrictEqual(seen.get(identity), observation)) throw Error('CONFLICTING_EVENT')
      return { kind: 'duplicate', key }
    }
    seen.set(identity, structuredClone(observation))
    if (requests.get(key) !== 'pending') return { kind: 'late', key }
    requests.set(key, 'completed')
    return { kind: 'accepted', key }
  }
  return { expect, cancel, receive }
}
