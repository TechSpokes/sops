// A number of a value as it is written. See "Numbers" in docs/engine.md.
// Nothing here recurses, so a text of any depth gets an answer.

const written = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/

// Whether a number token of JSON can be taken as a double. The double must
// be finite. A whole number must be the double exactly, because it would
// otherwise change without a trace. A fraction is the double nearest to it.
export function exact(token) {
  if (!written.test(token)) return false
  const number = Number(token)
  if (!Number.isFinite(number)) return false
  const [mantissa, exponent = '0'] = token.replace(/^-/, '').toLowerCase().split('e')
  const [whole, fraction = ''] = mantissa.split('.')
  const digits = (whole + fraction).replace(/0+$/, '')
  // The number is `digits` times ten to the power of `power`.
  const power = Number(exponent) - fraction.length + (whole + fraction).length - digits.length
  if (!digits || power < 0) return true
  return BigInt(digits) * 10n ** BigInt(power) === BigInt(Math.abs(number))
}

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

// A negative zero is zero: both are written `0`.
export const unsigned = (key, part) => part === 0 ? 0 : part

// The value of a JSON text for a run of a 1.2.0 plan. A text that is no
// JSON, that has a number which `exact` refuses, or that has a key twice
// in one object is refused. The code says which.
export function readValue(text) {
  let value
  try {
    value = JSON.parse(text, unsigned)
  } catch {
    throw Error('INVALID_JSON')
  }
  // The text is JSON, so only strings, numbers and brackets are followed.
  // Each open object has the keys seen so far, each open list has none.
  const open = []
  const number = /-?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y
  let key = false
  for (let at = 0; at < text.length; at++) {
    const sign = text[at]
    if (sign === '"') {
      const start = at
      // The closing quote has an even number of backslashes before it.
      for (;;) {
        at = text.indexOf('"', at + 1)
        let slashes = 0
        while (text[at - 1 - slashes] === '\\') slashes++
        if (slashes % 2 === 0) break
      }
      if (key) {
        const name = JSON.parse(text.slice(start, at + 1))
        if (open.at(-1).has(name)) throw Error('DUPLICATE_KEY')
        open.at(-1).add(name)
        key = false
      }
    } else if (sign === '{') {
      open.push(new Set())
      key = true
    } else if (sign === '[') open.push(null)
    else if (sign === '}' || sign === ']') open.pop()
    else if (sign === ',') key = Boolean(open.at(-1))
    else if (sign === '-' || (sign >= '0' && sign <= '9')) {
      number.lastIndex = at
      const [token] = number.exec(text)
      if (!exact(token)) throw Error('INVALID_NUMBER')
      at += token.length - 1
    }
  }
  return value
}
