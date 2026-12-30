// How many bytes a value has. See "Size of a value" in docs/engine.md.
// Nothing here recurses or copies, so a value of any size gets an answer.

// The most bytes of a value that a run of a 1.2.0 plan holds.
export const largestValue = 16777216

// A string between its quotes. Only a quote, a backslash, a control
// character and half of a surrogate pair are written in another way than
// in UTF-8.
const escaped = /["\\\u0000-\u001f\ud800-\udfff]/
const text = string => escaped.test(string) ? Buffer.byteLength(JSON.stringify(string)) : 2 + Buffer.byteLength(string)
// A number as JSON writes it. One that is not finite is written as null.
const plain = value => typeof value === 'string' ? text(value) : typeof value === 'number' ?
  (Number.isFinite(value) ? String(value).length : 4) : value === false ? 5 : 4

// The bytes of the canonical form of a value: the compact UTF-8 JSON text
// that a digest is taken of. The order of keys does not change the number,
// so nothing is sorted. Counting stops once `limit` is passed.
export function size(value, limit = Infinity) {
  let bytes = 0
  const open = [value]
  while (open.length && bytes <= limit) {
    const part = open.pop()
    if (part === null || typeof part !== 'object') bytes += plain(part)
    else if (Array.isArray(part)) {
      // The brackets and the commas.
      bytes += 2 + Math.max(0, part.length - 1)
      if (bytes <= limit) for (const member of part) open.push(member)
    } else {
      // The same, and each key with its colon.
      const keys = Object.keys(part)
      bytes += 2 + Math.max(0, keys.length - 1)
      for (const key of keys) {
        bytes += text(key) + 1
        open.push(part[key])
      }
    }
  }
  return bytes
}
export const small = value => size(value, largestValue) <= largestValue

// Whether no text of a value and no key holds half of a surrogate pair,
// and every number is finite. Such a text has no form in UTF-8, and such
// a number none in JSON, so neither can be written.
export function wellFormed(value) {
  const open = [value]
  while (open.length) {
    const part = open.pop()
    if (typeof part === 'string') {
      if (!part.isWellFormed()) return false
    } else if (typeof part === 'number') {
      if (!Number.isFinite(part)) return false
    } else if (Array.isArray(part)) for (const member of part) open.push(member)
    else if (part !== null && typeof part === 'object') {
      for (const [key, member] of Object.entries(part)) {
        if (!key.isWellFormed()) return false
        open.push(member)
      }
    }
  }
  return true
}
