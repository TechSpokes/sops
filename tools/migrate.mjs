// Decide whether a running execution can continue under another plan.
// See docs/migration.md.
import { isDeepStrictEqual } from 'node:util'
import { advancedReplay, recordedTransition } from './advanced.mjs'
import { replayHistory } from './history.mjs'
import { lockedDocuments } from './locked-schemas.mjs'
import { digest } from './plan.mjs'

// Every schema that a call refers to, with its content. An open call was sent
// under the old lock, so its answer must mean the same under the new one.
function referenced(document, call) {
  const found = new Map()
  function visit(node) {
    if (!node || typeof node !== 'object') return
    for (const [key, value] of Object.entries(node)) {
      if (key !== '$ref' || typeof value !== 'string') visit(value)
      else if (!found.has(value)) {
        const schema = document(value) ?? null
        found.set(value, schema)
        visit(schema)
      }
    }
  }
  visit(call)
  return Object.fromEntries(found)
}

const code = ({ message }) => /^[A-Z][A-Z_]+/.exec(message)?.[0] ?? 'REPLAY_FAILED'

// The journal of a plan reads every event before the first step is read.
// This is the first event that it refuses, with the record before it. A
// move stays in that record, because the admission names it.
function refusal(plan, history, admission) {
  const before = count => ({ ...history,
    events: history.events.filter((event, i) => i < count || event.kind === 'migrated').map((event, i) => ({ ...event, sequence: i + 1 })) })
  const refuses = count => {
    try {
      replayHistory(before(count), admission, plan)
    } catch (error) {
      return error
    }
  }
  const error = refuses(history.events.length)
  if (!error) return
  // Not an event: nothing of the record can be read.
  if (refuses(0)) return { code: code(error) }
  // The journal goes through the events in order, so a longer record is
  // refused as well.
  let [read, refused] = [0, history.events.length]
  while (refused - read > 1) {
    const middle = (read + refused) >> 1
    if (refuses(middle)) refused = middle
    else read = middle
  }
  return { code: code(error), history: before(read), effect: history.events[read].delivery?.effect }
}

// Everything that has happened under one plan, in order, and where it waits.
// `slots` takes the slot of each open call under this plan.
function observe(bundle, sources, { history, admission, payloads }, slots) {
  const facts = []
  const schemas = lockedDocuments(bundle.plan.lock, sources)
  const replay = advancedReplay(bundle, sources)
  // The record says which requests were claimed, however far a plan reads.
  const claimed = new Set(history.events.filter(event => event.kind === 'claimed').map(event => event.delivery.effect))
  let batch
  // A request holds all that a provider or a person was given. The slot is
  // only the name the author chose. A step without a claim is just a position.
  // `open` is the step where the run waits. A step where the plan stops
  // reading the record is not, so it has neither a stop rule nor contracts.
  function requests(open) {
    if (!batch) return
    const { step, join, calls, stopRule } = batch
    batch = undefined
    const sent = calls.map(({ slot, ...call }) => call)
    facts.push({ step, itemPath: [], ...(sent.some(call => claimed.has(call.effect)) && { join, calls: sent.map(call => digest(call)),
      ...(open && { stopRule: stopRule(), contracts: sent.map(call => digest(referenced(schemas, call))) }) }) })
  }
  // The reading stops at the request with the effect `last`.
  const halt = {}
  const hooks = last => ({
    onBatch(value) {
      batch = value
      if (value.calls.some(call => call.effect === last)) throw halt
    },
    onEdge(entry, { outcome }) {
      requests(false)
      facts.push({ ...recordedTransition(entry), ...(outcome && { outcome: digest(outcome) }) })
    }
  })
  // If the journal refuses an event, the steps are read from the events
  // before it, up to the request of that event. The plan stops there as it
  // does at an error of a step.
  const refused = refusal(bundle.plan, history, admission)
  try {
    if (refused) {
      if (refused.history) replay(refused.history, admission, payloads, hooks(refused.effect))
      requests(false)
      return { error: refused.code, facts }
    }
    const { status, outstanding = [] } = replay(history, admission, payloads, hooks())
    requests(true)
    for (const { effect, slot } of outstanding) if (slot) slots.set(effect, slot)
    return { status, facts, open: outstanding.map(({ effect }) => effect).sort() }
  } catch (error) {
    requests(false)
    return { error: error === halt ? refused.code : code(error), facts }
  }
}

// The first applicable reason wins. A different step or edge is another path.
const reasons = [['join', 'JOIN_CHANGED'], ['stopRule', 'JOIN_CHANGED'], ['calls', 'CALLS_CHANGED'], ['contracts', 'CONTRACT_CHANGED'],
  ['reads', 'READS_CHANGED'], ['outcome', 'OUTCOME_CHANGED']]
function divergence(before, after) {
  const index = before.facts.findIndex((fact, i) => !isDeepStrictEqual(fact, after.facts[i]))
  const fact = before.facts[index] ?? before.facts.at(-1)
  const other = after.facts[index]
  const { step, itemPath } = fact
  // Without a difference in the facts, the new plan cannot read the record.
  const unread = after.error ?? 'PATH_CHANGED'
  if (!other) return { step, itemPath, reason: unread }
  const samePath = ['step', 'itemPath', 'edge'].every(key => isDeepStrictEqual(fact[key], other[key])) && !fact.calls === !other.calls
  if (!samePath) return { step, itemPath, reason: 'PATH_CHANGED' }
  const [, reason] = reasons.find(([key]) => Object.hasOwn(other, key) && !isDeepStrictEqual(fact[key], other[key])) ?? []
  return { step, itemPath, reason: reason ?? unread }
}

// The history after the move, and the admission a host must store with it.
export function migrate(history, admission, { to, deployment, proof }) {
  const sequence = history.events.length + 1
  const from = admission.current?.revision ?? history.revision
  return {
    // History 1.1.0 contains 1.0.0, so earlier events are kept as they are.
    history: { ...history, schemaVersion: '1.1.0',
      events: [...history.events, { sequence, kind: 'migrated', from, to, deployment, proof }] },
    admission: { ...admission, current: { revision: to, deployment },
      ...(Object.hasOwn(admission, 'headVersion') && { headVersion: sequence }) }
  }
}

// Drop recorded transitions, so both plans compute every edge themselves.
function observations(history, admission) {
  const events = history.events.filter(event => event.kind !== 'transition').map((event, i) => ({ ...event, sequence: i + 1 }))
  const { headVersion, ...trusted } = admission
  return { history: { ...history, events }, admission: trusted }
}

// `sources` resolves the lock of each plan. `deployment` is the deployment
// revision that the move puts in force. Without it the deployment stays.
// `bindings` holds what the deployment in force binds to each slot of the
// old plan in `from`, and what the deployment of the move binds to each
// slot of the new plan in `to`. With it, an open call that was sent to a
// provider must keep its binding. The result holds a proof and its digest,
// or the first difference.
export function checkMigration(history, admission, oldPlan, newPlan, { payloads, sources, newSources = sources, deployment, bindings }) {
  const refuse = reason => ({ allowed: false, divergence: { reason } })
  // The record itself has to be valid first.
  const { status } = advancedReplay(oldPlan, sources)(history, admission, payloads)
  if (status !== 'pending') return refuse(status.startsWith('cancel') ? 'CANCELLED' : 'CLOSED')
  const from = oldPlan.revision
  const to = newPlan.revision
  // A move changes the plan, the deployment or both. Only the two revisions
  // of the deployment are compared, not what they bind.
  const inForce = admission.current?.deployment ?? history.deployment
  if (from === to && (deployment ?? inForce) === inForce) return refuse('SAME_PLAN')
  // The caller of this run relies on its contract, down to the schemas.
  const contract = ({ plan }, bytes) => [plan.provides, referenced(lockedDocuments(plan.lock, bytes), plan.provides)]
  if (!isDeepStrictEqual(contract(oldPlan, sources), contract(newPlan, newSources))) return refuse('CONTRACT_CHANGED')
  const stripped = observations(history, admission)
  const [oldSlots, newSlots] = [new Map(), new Map()]
  const before = observe(oldPlan, sources, { ...stripped, payloads }, oldSlots)
  // Replay the record as if the run had already moved.
  const unused = digest('proposed')
  const moved = migrate(stripped.history, stripped.admission, { to, deployment: deployment ?? unused, proof: unused })
  const after = observe(newPlan, newSources, { ...moved, payloads }, newSlots)
  if (!isDeepStrictEqual(before, after)) return { allowed: false, divergence: divergence(before, after) }
  // An attempt is settled under the binding it was sent under. The open
  // attempt of a call is its last claim. One that names a child was sent to
  // no provider: the child is looked up, whatever the slot is bound to.
  if (bindings) {
    const sent = effect => !history.events.findLast(event => event.kind === 'claimed' && event.delivery.effect === effect).delivery.child
    const kept = effect => {
      const [was, is] = [bindings.from[oldSlots.get(effect)], bindings.to[newSlots.get(effect)]]
      return was !== undefined && isDeepStrictEqual(was, is)
    }
    const effects = before.open.filter(effect => oldSlots.has(effect) && sent(effect) && !kept(effect))
    if (effects.length) return { allowed: false, divergence: { reason: 'BINDING_CHANGED', effects } }
  }
  const transitions = before.facts.filter(fact => fact.edge).map(({ step, itemPath, edge, reads }) => ({ step, itemPath, edge, reads }))
  const proof = { from, to, version: history.events.length, transitions, open: before.open }
  return { allowed: true, proof, digest: digest(proof) }
}

// Run the check again for every move in a record. Replay trusts the admission
// for the plan in force, so this is how an auditor finds a move without a valid
// proof. `plans` and `sources` give both by plan revision. `bindings` gives
// what a deployment binds to each slot of a plan, by both revisions. An
// auditor who has the deployments so repeats the rule for open calls.
export function auditMigrations(history, admission, { payloads, plans, sources, bindings }) {
  const { headVersion, current, ...original } = admission
  let trusted = original
  for (const [index, event] of history.events.entries()) {
    if (event.kind !== 'migrated') continue
    const { from, to, deployment, proof, sequence } = event
    const [oldPlan, newPlan] = [from, to].map(revision => plans.get(revision))
    if (!oldPlan || !newPlan) throw Error('UNKNOWN_PLAN')
    const inForce = trusted.current?.deployment ?? history.deployment
    const { digest, divergence } = checkMigration({ ...history, events: history.events.slice(0, index) }, trusted, oldPlan, newPlan,
      { payloads, sources: sources(from), newSources: sources(to), deployment,
        ...(bindings && { bindings: { from: bindings(inForce, from), to: bindings(deployment, to) } }) })
    if (divergence?.reason === 'BINDING_CHANGED') throw Error('BINDING_CHANGED ' + sequence)
    if (digest !== proof) throw Error('INVALID_PROOF ' + sequence)
    trusted = { ...original, current: { revision: to, deployment } }
  }
}
