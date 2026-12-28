// The circles of a graph: sets of nodes that all lead to each other. A node
// that leads to no other of its kind is a set of one. `next` lists what a
// node leads to and is called once for each node. The sets come in the order
// a walk finishes them, each after every set it leads to. The walk keeps its
// own stack, so the depth of the graph cannot exhaust the stack of the engine.
export function circles(roots, next) {
  const reached = new Map()
  const first = new Map()
  const open = []
  const waiting = new Set()
  const sets = []
  function enter(node, path) {
    reached.set(node, reached.size)
    first.set(node, reached.get(node))
    open.push(node)
    waiting.add(node)
    path.push({ node, below: next(node), at: 0 })
  }
  for (const root of roots) {
    if (reached.has(root)) continue
    const path = []
    enter(root, path)
    while (path.length) {
      const step = path.at(-1)
      const { node, below } = step
      if (step.at < below.length) {
        const child = below[step.at++]
        if (!reached.has(child)) enter(child, path)
        else if (waiting.has(child)) first.set(node, Math.min(first.get(node), reached.get(child)))
        continue
      }
      path.pop()
      const outer = path.at(-1)?.node
      if (outer !== undefined) first.set(outer, Math.min(first.get(outer), first.get(node)))
      if (first.get(node) !== reached.get(node)) continue
      const set = open.splice(open.lastIndexOf(node))
      for (const member of set) waiting.delete(member)
      sets.push(set)
    }
  }
  return sets
}
