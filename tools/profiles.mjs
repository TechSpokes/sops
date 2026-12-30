import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'

const schema = JSON.parse(readFileSync(new URL('../schemas/profiles/1.0.0.schema.json', import.meta.url)))
const ajv = new Ajv({ ownProperties: true }).addSchema(schema)
const engineValid = ajv.getSchema(schema.$id + '#/$defs/engine')
const requirementsValid = ajv.getSchema(schema.$id + '#/$defs/requirements')
const dependencies = new Map([
  ['core', []], ['collections', ['core']], ['durability', ['core']],
  ['messaging', ['durability']], ['human', ['durability']], ['artifacts', ['durability']]
])

// The caller authenticates the S2 bundle and requirements before preflight.
export function checkProfiles({ plan, revision }, engine, required) {
  if (!['1.0.0','1.1.0','1.2.0'].includes(plan.schemaVersion)) throw Error('UNSUPPORTED_PLAN')
  if (!requirementsValid(required) || !engineValid(engine)) throw Error('INVALID_MANIFEST')
  if (required.revision !== revision) throw Error('REVISION_MISMATCH')
  const needed = new Set(['core', ...Object.keys(required.profiles).sort()])
  if (plan.schemaVersion !== '1.0.0' && engine.extensions['org.sops.workflow'] !== plan.schemaVersion)
    throw Error('EXTENSION_MISMATCH org.sops.workflow')
  for (const node of plan.nodes) {
    if (node.map || node.parallel || node.loop || node.aggregate) needed.add('collections')
    if (node.wait) needed.add('messaging')
    if (node.approval) needed.add('human')
  }
  for (const name of needed) {
    if (!dependencies.has(name)) throw Error('UNKNOWN_PROFILE ' + name)
    for (const dependency of dependencies.get(name)) needed.add(dependency)
  }
  for (const name of [...needed].sort()) {
    if ((required.profiles[name] ?? '1.0.0') !== '1.0.0' ||
        !Object.hasOwn(engine.profiles, name) || engine.profiles[name] !== '1.0.0')
      throw Error('PROFILE_MISMATCH ' + name)
  }
  for (const name of Object.keys(required.extensions).sort()) {
    if (!Object.hasOwn(engine.extensions, name) || engine.extensions[name] !== required.extensions[name])
      throw Error('EXTENSION_MISMATCH ' + name)
  }
  const fields = ['interaction','effects','idempotency','cancellation']
  for (const op of [plan.provides, ...plan.nodes.flatMap(n => n.parallel ? Object.values(n.parallel) : n.slot ? [n] : []).map(n => n.operation)]) {
    // Every engine for this plan version evaluates the pure checks.
    if (op.effects === 'pure') continue
    if (!engine.guarantees.some(g => fields.every(k => g[k] === op[k])))
      throw Error('UNSUPPORTED_GUARANTEE ' + op.operation)
  }
  return [...needed].sort()
}
