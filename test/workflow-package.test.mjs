import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { published } from '../tools/checks.mjs'
import { composition, deps, review, source } from '../tools/orders-example.mjs'
import { deploymentRevision, preparePackage } from '../tools/package.mjs'
import { compilePlan } from '../tools/plan.mjs'
import { admitProviders } from '../tools/provider-bindings.mjs'
import { fixtureProvider } from '../tools/provider-example.mjs'

const read = path => readFileSync(new URL('../examples/orders/' + path, import.meta.url))
const pin = data => 'sha256-' + createHash('sha256').update(data).digest('hex')
const json = value => Buffer.from(JSON.stringify(value))
const locked = deps()
const provider = fixtureProvider(locked.catalog)
const engine = { schemaVersion: '1.0.0', extensions: { 'org.sops.workflow': '1.2.0' },
  profiles: Object.fromEntries(['core', 'collections', 'durability', 'messaging', 'human'].map(name => [name, '1.0.0'])),
  guarantees: [{ interaction: 'requestReply', effects: 'write', cancellation: 'cooperative', idempotency: 'keyed' }] }

// `children` maps a slot to the workflow it is bound to.
function bindingsFor({ plan }, children, revisions) {
  const { bindings } = provider.bind({ plan: { nodes: plan.nodes.filter(node => node.operation?.effects !== 'pure') } })
  return { schemaVersion: '1.1.0', bindings: bindings.map(binding => children[binding.slot] ?
    { slot: binding.slot, operation: binding.operation, workflow: revisions[children[binding.slot]] } : binding) }
}
function build(workflows, application, edit = () => {}) {
  const bundles = Object.fromEntries(Object.entries(workflows).map(([name, text]) => [name, compilePlan(text, locked)]))
  const revisions = Object.fromEntries(Object.entries(bundles).map(([name, { revision }]) => [name, revision]))
  const manifest = { schemaVersion: '1.1.0', entry: application.entry, workflows: revisions, files: [] }
  const files = new Map()
  function add(role, path, data, workflow) {
    manifest.files.push({ role, path, integrity: pin(data), ...(workflow && { workflow }) })
    files.set(path, data)
  }
  add('catalog', 'catalog.json', json(locked.catalog))
  add('dependencies', 'dependencies.json', json({ lock: locked.lock, catalogIntegrity: locked.catalogIntegrity }))
  add('payload', 'payloads.json', read('payloads.json'))
  add('payload', 'checks.json', published.bytes)
  add('asset', 'config.json', json({}))
  add('composition', 'composition.json', json(application))
  for (const [name, bundle] of Object.entries(bundles)) {
    const children = Object.fromEntries(Object.entries(application.bindings[name] ?? {}).filter(([, target]) => workflows[target]))
    const documents = { workflow: Buffer.from(workflows[name]),
      requirements: json({ schemaVersion: '1.0.0', profiles: {}, extensions: {}, revision: bundle.revision }),
      bindings: json(bindingsFor(bundle, children, revisions)) }
    edit(name, documents)
    // Directory names are lowercase. Component names are not.
    for (const [role, data] of Object.entries(documents)) add(role, name.toLowerCase() + '/' + role + '.json', data, name)
  }
  return { manifest, files }
}
const prepare = pkg => preparePackage(pkg, deploymentRevision(pkg.manifest, pkg.files, pkg.manifest.workflows), engine)
const orders = (edit, application = composition()) => build({ orders: source, review }, application, edit)

test('the committed composition matches the plans', () => {
  assert.deepEqual(composition(), JSON.parse(read('composition.json')))
})

test('prepare a parent and its child and admit both', () => {
  const pkg = orders()
  const { entry, workflows, assets } = prepare(pkg)
  assert.equal(entry, 'orders')
  assert.deepEqual([...workflows.keys()], ['orders', 'review'])
  assert.deepEqual(workflows.get('review').profiles, ['core', 'durability', 'human'])
  const plans = new Map([...workflows.values()].map(({ bundle }) => [bundle.revision, bundle.plan]))
  const asked = []
  const admit = (name, allow = () => true, known = plans) => admitProviders(workflows.get(name).bundle, workflows.get(name).bindings,
    { registry: provider.registry, assets, workflows: known, authorize: binding => { asked.push(...binding.operation.permissions); return allow(binding) } })
  assert.equal(admit('orders').get('review').workflow, workflows.get('review').bundle.revision)
  assert.deepEqual(asked, ['reviewOrder'])
  admit('review')
  assert.throws(() => admit('orders', binding => !binding.workflow), /DENIED review/)
  assert.throws(() => admit('orders', undefined, new Map()), /UNKNOWN_WORKFLOW review/)
  assert.throws(() => admit('orders', undefined, new Map([[workflows.get('review').bundle.revision, workflows.get('orders').bundle.plan]])),
    /PROVIDER_MISMATCH/)
})

test('identity covers the workflow of each file and the entry', () => {
  const { manifest, files } = orders()
  const identity = m => deploymentRevision(m, files, m.workflows)
  assert.equal(identity({ ...manifest, files: [...manifest.files].reverse() }), identity(manifest))
  assert.notEqual(identity({ ...manifest, entry: 'review' }), identity(manifest))
  const other = structuredClone(manifest)
  for (const file of other.files) if (file.role === 'requirements') file.workflow = file.workflow === 'orders' ? 'review' : 'orders'
  assert.notEqual(identity(other), identity(manifest))
  for (const [edit, code] of [
    [m => { m.files.find(f => f.role === 'workflow').workflow = 'other' }, /UNKNOWN_WORKFLOW/],
    [m => { m.files.find(f => f.role === 'bindings').workflow = 'review' }, /DUPLICATE_ROLE bindings review/],
    [m => { delete m.files.find(f => f.role === 'bindings').workflow }, /INVALID_PACKAGE/],
    [m => { m.files.find(f => f.role === 'catalog').workflow = 'orders' }, /INVALID_PACKAGE/],
    [m => { m.files = m.files.filter(f => f.role !== 'composition') }, /MISSING_ROLE composition|INVALID_PACKAGE/]
  ]) {
    const changed = structuredClone(manifest)
    edit(changed)
    assert.throws(() => identity(changed), code)
  }
})

test('the composition must describe the package', () => {
  const change = (edit, code) => {
    const application = composition()
    edit(application)
    assert.throws(() => prepare(orders(undefined, application)), code)
  }
  change(app => { app.components.review.kind = 'remote' }, /COMPOSITION_MISMATCH components/)
  change(app => { app.components.payments.provides.splice(0, 1) }, /WRONG_PORT orders.payments/)
  change(app => { app.components.payments.provides.splice(1, 1) }, /MISSING_RECONCILE orders.payments/)
  change(app => { app.components.review.provides[0].permissions = [] }, /INCOMPATIBLE_PORT review/)
  // The binding of the child slot names an adapter although the composition names a workflow.
  assert.throws(() => prepare(orders((name, documents) => {
    if (name === 'orders') documents.bindings = json(bindingsFor(compilePlan(source, locked), {}, {}))
  })), /COMPOSITION_MISMATCH orders.review/)
  assert.throws(() => prepare(orders((name, documents) => {
    if (name === 'orders') documents.requirements = json({ schemaVersion: '1.0.0', profiles: {}, extensions: {}, revision: pin('x') })
  })), /REVISION_MISMATCH/)
})

test('a binding for a check is rejected', () => {
  const { workflows, assets } = prepare(orders())
  const { bundle, bindings } = workflows.get('orders')
  const wrong = provider.bind(bundle)
  assert.ok(wrong.bindings.some(binding => binding.slot === 'limit'))
  assert.throws(() => admitProviders(bundle, { ...wrong, schemaVersion: '1.1.0' }, { registry: provider.registry, assets, authorize: () => true }),
    /PURE_OPERATION limit/)
  const retry = { maxAttempts: 3, backoff: { initialMs: 100, factor: 2, maxMs: 300 }, deadlineMs: 1000 }
  const plans = new Map([...workflows.values()].map(w => [w.bundle.revision, w.bundle.plan]))
  const admit = doc => admitProviders(bundle, doc, { registry: provider.registry, assets, workflows: plans, authorize: () => true })
  const withRetry = slot => ({ ...bindings, bindings: bindings.bindings.map(b => b.slot === slot ? { ...b, retry } : b) })
  assert.deepEqual(admit(withRetry('payments')).get('payments').retry, retry)
  assert.throws(() => admit(withRetry('review')), /INVALID_BINDINGS/)
  assert.throws(() => admit({ ...withRetry('payments'), schemaVersion: '1.0.0' }), /INVALID_BINDINGS/)
})

// Every workflow provides the review contract and asks the next one. Each
// has its own ID and so its own plan revision, unless `same` is set.
function chain(length, last = 'desk', same = false) {
  const link = i => JSON.stringify({ schemaVersion: '1.2.0', id: 'https://example.org/workflows/chain/' + (same ? 0 : i),
    provides: locked.catalog.find(op => op.operation === 'review'), start: 'go',
    requires: { next: { contract: 'https://contracts.example.org/orders/review/1', operation: 'review' } },
    steps: { go: { call: 'next', input: { from: '/input' }, success: 'done', error: 'failed' },
      done: { return: { from: '/steps/go/output' } }, failed: { fail: 'expired', payload: { from: '/entry/value' } } } })
  const names = Array.from({ length }, (_, i) => 'w' + i)
  const { plan } = compilePlan(link(0), locked)
  const requires = { next: { contract: plan.provides.contract, operation: plan.provides.operation } }
  const application = { schemaVersion: '1.1.0', entry: 'w0', components: Object.fromEntries(names.map(name =>
    [name, { kind: 'workflow', provides: [plan.provides], requires }])),
  bindings: Object.fromEntries(names.map((name, i) => [name, { next: names[i + 1] ?? last }])) }
  if (last === 'desk') application.components.desk = { kind: 'remote', provides: [plan.provides], requires: {} }
  return build(Object.fromEntries(names.map((name, i) => [name, link(i)])), application)
}
test('cycles and chains of more than eight workflows are rejected', () => {
  assert.equal(prepare(chain(8)).workflows.size, 8)
  assert.throws(() => prepare(chain(9)), /WORKFLOW_DEPTH/)
  assert.throws(() => prepare(chain(2, 'w0')), /CYCLE w0/)
})

test('two workflows of a package cannot have the same plan revision', () => {
  // A binding names the child by its revision, so it would name all three.
  const pkg = chain(3, 'desk', true)
  assert.equal(new Set(Object.values(pkg.manifest.workflows)).size, 1)
  assert.throws(() => prepare(pkg), /^Error: AMBIGUOUS_WORKFLOW w0 w1 w2$/)
  assert.equal(new Set(Object.values(chain(3).manifest.workflows)).size, 3)
  assert.equal(prepare(chain(3)).workflows.size, 3)
})
