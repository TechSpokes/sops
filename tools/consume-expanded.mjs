// Execute only after verification, from a private read-only extraction.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual as equal } from 'node:util'
import { preparePackage, readPackage } from './package.mjs'
import { admitProviders } from './provider-bindings.mjs'
import { fixtureProvider } from './provider-example.mjs'
import { checkProfiles } from './profiles.mjs'
import { readWorkflow } from './workflow.mjs'
import { replayHistory, appendReceipt } from './history.mjs'
import { advancedReplay } from './advanced.mjs'

const path = name => fileURLToPath(new URL('../' + name,import.meta.url))
const load = name => JSON.parse(readFileSync(path(name + '.json')))
const suite = load('conformance/expanded')
const catalog = load('examples/plans/catalog')
const report = { format:suite.format, passed:[], mismatches:[] }
function compare(id, expected, actual) {
  if (equal(expected,actual)) report.passed.push(id)
  else report.mismatches.push({ id, expected, actual })
}

const tested = new Set()
function reject(id, action) {
  const expected = suite.rejections[id]
  if (!expected || tested.has(id)) throw Error('UNKNOWN_CASE ' + id)
  tested.add(id)
  let result = 'accepted'
  try { action() } catch (error) { result = error.message }
  compare(id, expected, result)
}

const packages = new Map()
for (const [name, expected] of Object.entries(suite.packages)) {
  const pkg = readPackage(path('packages/' + name))
  const engine = load('engines/' + name)
  const prepared = preparePackage(pkg,expected.deployment,engine)
  const { bundle, bindings, assets, profiles } = prepared
  compare('plan.' + name,load('examples/plans/' + (expected.plan ?? name)),bundle)
  compare('profiles.' + name,expected.profiles,profiles)
  const { registry } = fixtureProvider(catalog,expected.providerVersion)
  const selected = admitProviders(bundle,bindings,{ registry, assets, authorize:b => !b.credentialRef })
  compare('slots.' + name,expected.slots,[...selected.keys()].sort())
  packages.set(name,{ pkg, engine, ...prepared })
}
const original = load('examples/profiles/matrix')
for (const row of original.matrix) {
  let decision = 'ok'
  try { checkProfiles(packages.get(row.plan).bundle,row.engine ?? original.engine,row.requirements) }
  catch (error) { decision = error.message.split(' ')[0] }
  compare('legacy.' + row.id,row.expected,decision)
}

const { pkg, engine, deployment, bundle, bindings, assets } = packages.get('advanced')
const other = packages.get('alternate').deployment
reject('deployment.otherPin', () => preparePackage(pkg,other,engine))
for (const [id,edit] of Object.entries({
  changedConfig: files => files.set('config.json',Buffer.from('{ }')),
  extraFile: files => files.set('extra',Buffer.alloc(0)),
  missingPayload: files => files.delete('payload.json')
})) {
  const files = new Map(pkg.files)
  edit(files)
  reject('deployment.' + id, () => preparePackage({ ...pkg, files },deployment,engine))
}
for (const [id,edit] of Object.entries({
  workflowVersion: e => e.extensions['org.sops.workflow'] = '1.0.0',
  noHuman: e => delete e.profiles.human,
  noMessaging: e => delete e.profiles.messaging,
  noDurability: e => delete e.profiles.durability,
  noCollections: e => delete e.profiles.collections,
  noGuarantees: e => e.guarantees = []
})) {
  const candidate = structuredClone(engine)
  edit(candidate)
  reject('engine.' + id, () => preparePackage(pkg,deployment,candidate))
}
for (const [id,edit] of Object.entries({
  'bindings.missing': (_,list) => list.pop(),
  'bindings.duplicate': (_,list) => list.push(list[0]),
  'bindings.wrongOperation': (_,list) => list[0].operation = bundle.plan.provides,
  'provider.otherVersion': host => host.registry = fixtureProvider(catalog,'2').registry,
  'provider.wrongBytes': host => host.provider.bytes = Buffer.from('other'),
  'provider.noOperations': host => host.provider.operations = [],
  'provider.changedGuarantee': host => host.provider.operations.find(op => op.operation === 'reviewRequirement').effects = 'write',
  'provider.ambiguous': host => host.provider.operations.push(...catalog),
  'provider.badConfig': host => host.provider.accepts = () => false,
  'provider.denied': host => host.authorize = () => false
})) {
  const host = { ...fixtureProvider(catalog), assets, authorize:() => true }
  const doc = structuredClone(bindings)
  edit(host,doc.bindings)
  reject(id, () => admitProviders(bundle,doc,host))
}

const source = pkg.files.get('workflow.yaml').toString()
for (const { replace, with:replacement, ...expected } of suite.diagnostics) {
  let actual = 'accepted'
  try { readWorkflow(source.replace(replace,replacement),'advanced.yaml') }
  catch ({ code, pointer, line, col }) { actual = { code, pointer, line, col } }
  compare('source.' + expected.code,expected,actual)
}

const history = load('examples/history')
const { admission, phases } = suite.recovery
const prefix = (h,n) => ({ ...h, events:h.events.slice(0,n) })
const restart = h => JSON.parse(JSON.stringify(h))
compare('recovery.head',phases.length - 1,history.events.length)
for (const [headVersion, expected] of phases.entries()) {
  const result = replayHistory(restart(prefix(history,headVersion)),{ ...admission, headVersion })
  compare('recovery.' + headVersion,expected,result.checkpoints.map(c => c.state.phase))
}
const { sequence, ...receipt } = history.events[4]
const duplicate = appendReceipt(history,admission,receipt)
compare('recovery.duplicate',{ history, changed:false },duplicate)
reject('recovery.conflict', () => appendReceipt(history,admission,{ ...receipt,payload:history.input }))
reject('recovery.truncated', () => replayHistory(prefix(history,7),{ ...admission, headVersion:8 }))
const retry = prefix(history,2)
retry.events.push({ ...history.events[3],sequence:3 })
reject('recovery.unfencedRetry', () => replayHistory(retry,admission))
const stale = prefix(history,4)
stale.events.push({ ...receipt,sequence,delivery:history.events[0].delivery })
reject('recovery.staleReceipt', () => replayHistory(stale,admission))
reject('recovery.outOfOrder', () => replayHistory({ ...history,events:history.events.slice(1) },admission))

// Replay has no registry, credentials, clock, authorization callback or dispatch port.
const sources = new Map([[bundle.plan.lock.resources[0].retrieval,pkg.files.get('payload.json')]])
const replay = advancedReplay(bundle,sources)
const deployed = load('conformance/deployed')
const reference = load('conformance/advanced')
const occurrence = r => [r.step,...r.itemPath].join('/')
compare('replay.inventory',Object.keys(suite.inputs).sort(),Object.keys(deployed).sort())
for (const [name,input] of Object.entries(suite.inputs)) {
  const { history:h, payloads } = deployed[name]
  const pin = { execution:suite.execution, revision:bundle.revision, deployment, input }
  const bytes = new Map(Object.entries(payloads).map(([k,v]) => [k,Buffer.from(v)]))
  // Only the deployment differs from the original synthetic S9 example.
  const baseline = reference[name]
  compare('reference.' + name,{ ...baseline,history:{ ...baseline.history,deployment } },deployed[name])
  const decisions = suite.prefixes[name]
  compare('head.' + name,decisions.length - 1,h.events.length)
  for (const [headVersion, decision] of decisions.entries()) {
    const result = replay(restart(prefix(h,headVersion)),{ ...pin, headVersion },bytes)
    const actual = result.status === 'pending'
      ? [result.ready.map(occurrence),result.outstanding.map(occurrence)] : result.status
    compare('prefix.' + name + '.' + headVersion,decision,actual)
  }
  compare('terminal.' + name,baseline.expected,replay(h,pin,bytes))
  if (name !== 'mixed') continue
  reject('replay.otherDeployment', () => replay(h,{ ...pin,deployment:other },bytes))
  reject('replay.otherInput', () => replay(h,{ ...pin,input:suite.inputs.empty },bytes))
  reject('replay.changedPayload', () => replay(h,pin,new Map(bytes).set(input,Buffer.from('{}'))))
  const wrong = prefix(restart(h),1)
  wrong.events[0].delivery.itemPath = [1]
  reject('replay.wrongOccurrence', () => replay(wrong,pin,bytes))
  const terminal = restart(h)
  terminal.events.at(-1).payload = input
  reject('replay.wrongTerminal', () => replay(terminal,pin,bytes))
}
compare('rejection.inventory',Object.keys(suite.rejections).sort(),[...tested].sort())
console.log(JSON.stringify(report))
if (report.mismatches.length) process.exitCode = 1
