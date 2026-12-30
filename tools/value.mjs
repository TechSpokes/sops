// A number of a value as it is read. See "Numbers" in docs/engine.md.

const written = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/

// Whether a number token is written as in JSON and a double holds it. It
// is read as the double nearest to it, as JSON is read everywhere.
export const readable = token => written.test(token) && Number.isFinite(Number(token))

// The decimal number that ECMAScript writes for a double, without its
// sign: whole digits and a power of ten.
function decimal(number) {
  const [mantissa, exponent = '0'] = String(Math.abs(number)).split('e')
  const [whole, fraction = ''] = mantissa.split('.')
  return [BigInt(whole + fraction), Number(exponent) - fraction.length]
}

// Whether `value` is a multiple of `of`. Both are taken as the decimal
// numbers of their written forms, so 0.07 and 19.99 are multiples of 0.01.
export function multiple(value, of) {
  const [a, x] = decimal(value), [b, y] = decimal(of)
  const low = Math.min(x, y)
  return b !== 0n && (a * 10n ** BigInt(x - low)) % (b * 10n ** BigInt(y - low)) === 0n
}

// The value of a JSON text for a run of a 1.2.0 plan, as JSON is read
// everywhere: a number is the nearest double, and of a key that is written
// twice the last one counts. A negative zero is zero, because both are
// written `0`. Throws `INVALID_JSON` for a text that cannot be read: one
// that is no JSON, or one with a number that no double holds.
export function readValue(text) {
  try {
    return JSON.parse(text, (key, part) => {
      if (typeof part !== 'number') return part
      if (!Number.isFinite(part)) throw Error()
      return part === 0 ? 0 : part
    })
  } catch {
    throw Error('INVALID_JSON')
  }
}
