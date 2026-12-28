// How deep a value is nested. See "Depth of a value" in docs/outcomes.md.
// Nothing here recurses, so a value of any depth gets an answer.

// The most levels of a value that a run of a 1.2.0 plan uses.
export const deepestValue = 128

// The levels of a value. A value that is no object and no list has one. An
// object or a list has one more than its deepest member, and two if it is
// empty. Counting stops once `limit` is passed.
export function levels(value, limit = Infinity) {
  let most = 0
  const open = [[value, 1]]
  while (open.length && most <= limit) {
    const [part, level] = open.pop()
    const holds = part !== null && typeof part === 'object'
    if (most < level + holds) most = level + holds
    if (holds) for (const member of Array.isArray(part) ? part : Object.values(part)) open.push([member, level + 1])
  }
  return most
}
export const shallow = value => levels(value, deepestValue) <= deepestValue

// Run `work`. If a value is nested deeper than the stack of this tool can
// follow, the tool ends with a stable code and never with a raw error.
export function bounded(work) {
  try {
    return work()
  } catch (error) {
    if (!(error instanceof RangeError) || !/call stack/.test(error.message)) throw error
    throw Object.assign(new Error('VALUE_DEPTH'), { code: 'VALUE_DEPTH' })
  }
}
