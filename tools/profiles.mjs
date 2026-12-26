// Preflight for structurally validated S2 plans. Exact versions only.
const dependencies = new Map([
  ['core', []], ['collections', ['core']], ['durability', ['core']],
  ['messaging', ['durability']], ['human', ['durability']], ['artifacts', ['durability']]
])

export function checkProfiles(plan, engine, required = []) {
  if (plan.schemaVersion !== '1.0.0') throw Error('UNSUPPORTED_PLAN')
  const needed = new Set(['core', ...required])
  for (const node of plan.nodes) if (node.map) needed.add('collections')
  for (const name of needed) {
    if (!dependencies.has(name)) throw Error('UNKNOWN_PROFILE ' + name)
    for (const dependency of dependencies.get(name)) needed.add(dependency)
  }
  for (const name of [...needed].sort()) {
    if (!Object.hasOwn(engine.profiles, name) || engine.profiles[name] !== '1.0.0')
      throw Error('PROFILE_MISMATCH ' + name)
  }
  for (const op of [plan.provides, ...plan.nodes.filter(n => n.slot).map(n => n.operation)]) {
    if (!engine.interactions.includes(op.interaction)) throw Error('UNSUPPORTED_INTERACTION ' + op.interaction)
  }
  return [...needed].sort()
}
