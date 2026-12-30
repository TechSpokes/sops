// Warn about logic that compiles but cannot do what its author meant.
import { bindingTree, checkReads } from './bindings.mjs'
import { checkBindings } from './check-bindings.mjs'
import { operations, planGraph } from './step-shape.mjs'

const reaches = (steps, starts, stop = () => false) => {
  const found = new Set(starts)
  for (const name of found) if (!stop(name)) for (const { target } of steps[name].exits) found.add(target)
  return found
}

// `sources` holds the locked schemas. Warnings never change a plan.
export function lint({ plan, sourceMap }, sources) {
  const { steps } = planGraph(plan)
  const nodes = new Map(plan.nodes.map(node => [node.id, node]))
  const warnings = []
  const keyed = !['1.0.0', '1.1.0'].includes(plan.schemaVersion)
  const warn = (id, field, code, message) =>
    warnings.push({ code, pointer: sourceMap[id].pointer + (field && '/' + field), message })

  // Every step result a step reads, by pointer parts.
  const reads = new Map(plan.nodes.map(({ id }) => {
    const found = []
    for (const binding of Object.values(steps[id].bindings)) checkReads(bindingTree(binding), parts => found.push(parts))
    return [id, found]
  }))
  const readsFrom = (id, sources) => reads.get(id).some(([root, step]) => root === 'steps' && sources.has(step))
  const writes = node => operations(node).some(op => op.effects === 'write')

  for (const node of plan.nodes) {
    const { id } = node
    const { exits, bindings } = steps[id]
    const decision = bindings.decide ? 'decide' : bindings.route && 'route'
    if (decision && Object.hasOwn(bindings[decision], 'value'))
      warn(id, decision, 'CONSTANT_DECISION', 'The decision reads a literal, so it always takes the same edge.')

    // Reading the edge afterwards gives separate edges a meaning.
    const told = plan.nodes.some(other => reads.get(other.id).some(([root, step, field]) =>
      root === 'steps' && step === id && field === 'outcome')) ||
      exits.some(({ target }) => reads.get(target).some(([root]) => root === 'entry'))
    if (exits.length > 1 && new Set(exits.map(exit => exit.target)).size === 1 && !told)
      warn(id, '', 'SAME_TARGET', 'Every edge leads to ' + exits[0].target + ', and no step reads which one was taken.')

    // Frozen versions have no place to declare a key.
    if (keyed) for (const [field, op] of node.parallel ? Object.entries(node.parallel).map(([name, call]) =>
      ['parallel/' + name, call.operation]) : [['', node.operation]])
      if (op?.effects === 'write' && !op.businessKey)
        warn(id, field, 'NO_BUSINESS_KEY', 'A new run of the same business action repeats this write. Declare a businessKey on ' + op.operation + '.')

    if ((node.map ?? node).join === 'requireAll' && writes(node))
      warn(id, '', 'WRITE_IN_REQUIRE_ALL', 'After one member fails, timing decides which other writes had already started.')

    if ((node.map ?? node).join === 'collect') uninspected(id)
    if (node.approval) unseen(id)
  }

  // Follow the collected result. Stop at a decision that depends on it.
  function uninspected(origin) {
    const carries = new Set([origin])
    const informs = new Set([origin])
    const inspects = id => steps[id].bindings.decide || steps[id].bindings.route ? readsFrom(id, informs) : false
    const order = [...reaches(steps, steps[origin].exits.map(exit => exit.target))]
    // An aggregate passes the members on. A call can analyze them.
    for (let size; size !== informs.size + carries.size;) {
      size = informs.size + carries.size
      for (const id of order) {
        const node = nodes.get(id)
        if (node.aggregate && readsFrom(id, carries)) carries.add(id)
        if ((node.aggregate || operations(node).length) && readsFrom(id, informs)) informs.add(id)
      }
    }
    const open = reaches(steps, steps[origin].exits.filter(exit => exit.edge === 'success').map(exit => exit.target), inspects)
    for (const id of [...open].sort()) {
      const node = nodes.get(id)
      if ((node.return || writes(node)) && readsFrom(id, carries))
        warn(id, node.return ? 'return' : '', 'UNCHECKED_COLLECT',
          'This step uses the collected result of ' + origin + ', but no decision on the way looked for failed members.')
    }
  }

  // Compare what was approved with what a later return gives back.
  function unseen(origin) {
    const subject = reads.get(origin)
    const { approved } = nodes.get(origin)
    const later = reaches(steps, [approved])
    const covers = parts => parts[0] !== 'steps' || parts[1] === origin || later.has(parts[1]) ||
      subject.some(seen => seen.every((part, i) => parts[i] === part))
    for (const id of [...later].sort())
      if (nodes.get(id).return && !reads.get(id).every(covers))
        warn(id, 'return', 'APPROVAL_SUBJECT', 'Heuristic: this result was not part of the subject approved at ' + origin + '.')
  }

  for (const id of checkBindings(plan, { lock: plan.lock, sources }).covered)
    warn(id, 'else', 'UNREACHABLE_ELSE', 'Every possible value has a case, so else is never taken.')
  return warnings.sort((a, b) => a.pointer < b.pointer ? -1 : a.pointer > b.pointer ? 1 : a.code < b.code ? -1 : 1)
}
