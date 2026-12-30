// S2 canonical JSON shared by compilation and history verification.
import { createHash } from 'node:crypto'
import { bounded } from './levels.mjs'

export function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])]))
  }
  return value
}

// Canonical key order, as `ordered` gives it: array indexes first in numeric
// order, then the other keys by UTF-16 code unit.
const isIndex = key => /^(0|[1-9][0-9]*)$/.test(key) && Number(key) < 4294967295
export const compareKeys = (a, b) => isIndex(a) ? (isIndex(b) ? a - b : -1) : isIndex(b) ? 1 : a < b ? -1 : a > b ? 1 : 0
// Names without repeats in that order.
export const inOrder = names => [...new Set(names)].sort(compareKeys)
// JSON Pointers key by key in that order. A place comes before the places
// inside it.
export function comparePointers(a, b) {
  const [left, right] = [a, b].map(pointer => pointer.split('/').map(key => key.replaceAll('~1', '/').replaceAll('~0', '~')))
  const at = left.findIndex((key, i) => key !== right[i])
  return at < 0 ? left.length - right.length : at < right.length ? compareKeys(left[at], right[at]) : 1
}

export const digest = value => bounded(() => 'sha256-' + createHash('sha256').update(JSON.stringify(ordered(value))).digest('hex'))

// Keep the last result for a resource lock. A lock pins every byte it names,
// so its digest identifies the result. The caller still verifies the bytes.
export function perLock(make) {
  let last
  return (lock, input) => {
    const key = digest(lock)
    if (last?.key !== key) last = { key, value: make(input) }
    return last.value
  }
}
