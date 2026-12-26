// First analysis profile: finite acyclic control flow, literal or pointer leaves.
// Each edge says whether the source operation produced a usable output.
function problem(code, location) {
  throw Object.assign(new Error(code + ' ' + location), { code, location })
}

function tokens(pointer, location) {
  if (typeof pointer !== 'string' || (pointer !== '' && !pointer.startsWith('/')) ||
      /~(?![01])/.test(pointer)) problem('INVALID_POINTER', location)
  return pointer.split('/').slice(1).map(t => t.replaceAll('~1', '/').replaceAll('~0', '~'))
}

export function readBinding(binding, context, location = '/binding') {
  if (!binding || typeof binding !== 'object' || Object.keys(binding).length !== 1) {
    problem('INVALID_BINDING', location)
  }
  if (Object.hasOwn(binding, 'value')) return structuredClone(binding.value)
  if (!Object.hasOwn(binding, 'from')) problem('INVALID_BINDING', location)
  let current = context
  for (const token of tokens(binding.from, location + '/from')) {
    if (current === null || typeof current !== 'object' ||
        (Array.isArray(current) && !/^(0|[1-9][0-9]*)$/.test(token)) ||
        !Object.hasOwn(current, token)) problem('MISSING_VALUE', location + '/from')
    current = current[token]
  }
  return structuredClone(current)
}

export function analyze({ start, steps }) {
  const names = Object.keys(steps).sort()
  if (!Object.hasOwn(steps, start)) problem('UNKNOWN_START', '/start')
  const incoming = new Map(names.map(name => [name, 0]))
  const edges = new Map()
  for (const name of names) {
    if (!/^[a-z][a-zA-Z0-9]*$/.test(name)) problem('INVALID_NAME', '/steps')
    const { exits, terminal } = steps[name]
    const path = '/steps/' + name + '/exits'
    if (!Array.isArray(exits) || (terminal === true) !== (exits.length === 0)) problem('INVALID_EXIT', path)
    edges.set(name, exits)
    exits.forEach(({ target, produces }, i) => {
      if (!incoming.has(target)) problem('UNKNOWN_TARGET', path + '/' + i + '/target')
      if (typeof produces !== 'boolean') problem('INVALID_EDGE', path + '/' + i + '/produces')
      incoming.set(target, incoming.get(target) + 1)
    })
  }
  const reachable = new Set([start])
  for (const name of reachable) for (const edge of edges.get(name)) reachable.add(edge.target)
  for (const name of names) if (!reachable.has(name)) problem('UNREACHABLE', '/steps/' + name)

  // Intersect guarantees from all predecessors. A failure edge can reach the
  // same destination as a success edge without making the result available.
  const available = new Map([[start, new Set()]])
  const ready = names.filter(name => incoming.get(name) === 0)
  for (const name of ready) {
    for (const { target, produces } of edges.get(name)) {
      const sent = new Set(available.get(name))
      if (produces) sent.add(name)
      const prior = available.get(target)
      available.set(target, prior ? new Set([...prior].filter(k => sent.has(k))) : sent)
      incoming.set(target, incoming.get(target) - 1)
      if (!incoming.get(target)) ready.push(target)
    }
  }
  if (ready.length !== names.length) problem('CYCLE_UNSUPPORTED', '/steps')
  for (const name of names) {
    const reads = steps[name].reads ?? []
    reads.forEach((pointer, index) => {
      const path = '/steps/' + name + '/reads/' + index
      const [root, producer, field] = tokens(pointer, path)
      if (root === 'input') return
      if (root !== 'steps' || field !== 'output') problem('INVALID_READ', path)
      if (!available.get(name).has(producer)) problem('OUTPUT_UNAVAILABLE', path)
    })
  }
  return Object.fromEntries(names.map(name => [name, [...available.get(name)].sort()]))
}
