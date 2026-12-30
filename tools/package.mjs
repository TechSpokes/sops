import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseDocument } from 'yaml'
import { compilePlan } from './plan.mjs'
import { checkProfiles } from './profiles.mjs'
import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { compose } from './compose.mjs'
import { calls } from './step-shape.mjs'

const read = version => JSON.parse(readFileSync(new URL('../schemas/package/' + version + '.schema.json', import.meta.url)))
const ajv = new Ajv({ ownProperties: true }).addSchema(read('1.0.0')).addSchema(read('1.1.0'))
const formats = new Map(['1.0.0', '1.1.0'].map(version => [version, ajv.getSchema('https://example.org/sops/package/' + version)]))
const digest = bytes => 'sha256-' + createHash('sha256').update(bytes).digest('hex')
const compare = ([a], [b]) => a < b ? -1 : a > b ? 1 : 0

const shared = ['catalog', 'dependencies', 'payload']
const own = ['workflow', 'requirements', 'bindings']
// Longest chain of workflows that call each other, the entry included.
const WORKFLOW_DEPTH = 8

// Input is an already isolated byte map. No filesystem paths are opened here.
// `revisions` is the compiled plan revision, or one per workflow since 1.1.0.
export function deploymentRevision(manifest, files, revisions) {
  if (!formats.get(manifest?.schemaVersion)?.(manifest)) throw Error('INVALID_PACKAGE')
  const single = manifest.schemaVersion === '1.0.0'
  if (!isDeepStrictEqual(single ? manifest.planRevision : manifest.workflows, revisions)) throw Error('PLAN_MISMATCH')
  const roles = new Set()
  const paths = new Set()
  const entries = []
  const slot = (role, workflow) => workflow ? role + ' ' + workflow : role
  for (const { role, path, integrity, workflow } of manifest.files) {
    if (path === 'package.json' || paths.has(path) ||
        /(^|\/)(con|prn|aux|nul|com[1-9]|lpt[1-9])([./]|$)/.test(path))
      throw Error('INVALID_PATH ' + path)
    if (workflow && !Object.hasOwn(manifest.workflows, workflow)) throw Error('UNKNOWN_WORKFLOW ' + workflow)
    const name = slot(role, workflow)
    if (roles.has(name) && !['asset', 'payload'].includes(role)) throw Error('DUPLICATE_ROLE ' + name)
    const bytes = files.get(path)
    if (!(bytes instanceof Uint8Array) || digest(bytes) !== integrity) throw Error('RESOURCE_DRIFT ' + path)
    paths.add(path)
    roles.add(name)
    entries.push(single ? [path, role, integrity] : [path, role, integrity, workflow ?? null])
  }
  const required = single ? [...own, ...shared] :
    [...shared, 'composition', ...Object.keys(manifest.workflows).flatMap(name => own.map(role => slot(role, name)))]
  for (const role of required) {
    if (!roles.has(role)) throw Error('MISSING_ROLE ' + role)
  }
  if (paths.size !== files.size) throw Error('UNDECLARED_RESOURCE')
  for (const path of paths) {
    const parts = path.split('/')
    while (parts.length > 1) {
      parts.pop()
      if (paths.has(parts.join('/'))) throw Error('PATH_COLLISION')
    }
  }
  entries.sort(compare)
  const plans = single ? [revisions] : [manifest.entry, Object.entries(revisions).sort(compare)]
  return digest(JSON.stringify(['sops.package', manifest.schemaVersion, ...plans, entries]))
}

function decode(bytes) {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

function json(bytes) {
  const text = decode(bytes)
  const value = JSON.parse(text)
  // JSON.parse alone collapses duplicate keys, including escaped spellings.
  const tree = parseDocument(text, { uniqueKeys: true, logLevel: 'silent' })
  if (tree.errors.length || tree.warnings.length) throw Error('AMBIGUOUS_JSON')
  return value
}

// Read a private, immutable staging directory. Never resolve a manifest path
// against the host filesystem. Traverse the actual directory inventory once.
export function readPackage(root) {
  const files = new Map()
  let total = 0
  let count = 0
  function visit(path, relative, depth) {
    if (++count > 4096 || depth > 32) throw Error('PACKAGE_LIMIT')
    const stat = lstatSync(path)
    if (stat.isDirectory()) {
      for (const name of readdirSync(path)) {
        visit(join(path, name), relative ? relative + '/' + name : name, depth + 1)
      }
    } else {
      if (!stat.isFile() || stat.nlink !== 1 || files.has(relative)) throw Error('UNSAFE_ENTRY')
      total += stat.size
      if (total > 64 * 1024 * 1024) throw Error('PACKAGE_LIMIT')
      files.set(relative, readFileSync(path))
    }
  }
  visit(root, '', 0)
  if (!files.has('package.json')) throw Error('MISSING_MANIFEST')
  const manifest = json(files.get('package.json'))
  files.delete('package.json')
  return { manifest, files }
}

// Every digest is checked before interpreting any package member.
// The caller must complete provider admission against an independent registry.
// `engine` is a manifest, or a function that picks one for a plan.
export function preparePackage({ manifest, files }, trustedRevision, engine) {
  const single = manifest.schemaVersion === '1.0.0'
  const deployment = deploymentRevision(manifest, files, single ? manifest.planRevision : manifest.workflows)
  if (deployment !== trustedRevision) throw Error('UNTRUSTED_DEPLOYMENT')
  // A binding names a child by its plan revision, and so does the header of
  // a run. Two names with one revision could not be told apart.
  if (!single) {
    const names = Object.keys(manifest.workflows).sort()
    const shared = names.filter(name => names.some(other => other !== name && manifest.workflows[other] === manifest.workflows[name]))
    if (shared.length) throw Error('AMBIGUOUS_WORKFLOW ' + shared.join(' '))
  }
  const roles = new Map()
  const payloads = new Map()
  const assets = new Map()
  for (const { role, path, integrity, workflow } of manifest.files) {
    const bytes = Uint8Array.from(files.get(path))
    if (role === 'payload') {
      json(bytes)
      if (payloads.has(integrity)) throw Error('AMBIGUOUS_PAYLOAD')
      payloads.set(integrity, bytes)
    } else if (role === 'asset') assets.set(integrity, bytes)
    else roles.set(workflow ? role + ' ' + workflow : role, bytes)
  }
  const deps = json(roles.get('dependencies'))
  if (Object.keys(deps).length !== 2 || !Object.hasOwn(deps, 'catalogIntegrity') || !Object.hasOwn(deps, 'lock')) throw Error('INVALID_DEPENDENCIES')
  const sources = new Map()
  for (const resource of deps.lock.resources) {
    const data = payloads.get(resource.integrity)
    if (!data || sources.has(resource.retrieval)) throw Error('PAYLOAD_MISMATCH')
    sources.set(resource.retrieval, data)
    payloads.delete(resource.integrity)
  }
  if (payloads.size) throw Error('UNUSED_PAYLOAD')
  const catalog = json(roles.get('catalog'))
  function prepare(name, revision) {
    const file = role => roles.get(name ? role + ' ' + name : role)
    const bundle = compilePlan(decode(file('workflow')), { ...deps, catalog, sources })
    if (bundle.revision !== revision) throw Error('PLAN_MISMATCH' + (name ? ' ' + name : ''))
    const requirements = json(file('requirements'))
    const profiles = checkProfiles(bundle, typeof engine === 'function' ? engine(bundle.plan) : engine, requirements)
    return { bundle, requirements, profiles, bindings: json(file('bindings')) }
  }
  if (single) return { deployment, ...prepare(undefined, manifest.planRevision), assets }
  const workflows = new Map(Object.entries(manifest.workflows).map(([name, revision]) => [name, prepare(name, revision)]))
  const composition = json(roles.get('composition'))
  if (composition.schemaVersion !== '1.1.0') throw Error('INVALID_COMPOSITION')
  compose(catalog, composition, { lock: deps.lock, sources })
  checkComposition(manifest, composition, workflows)
  return { deployment, entry: manifest.entry, workflows, composition, assets }
}

// The composition must describe the compiled workflows and their bindings.
export function checkComposition({ entry, workflows: revisions }, { entry: root, components, bindings }, workflows) {
  if (entry !== root) throw Error('COMPOSITION_MISMATCH entry')
  const isWorkflow = name => components[name].kind === 'workflow'
  const described = Object.keys(components).filter(isWorkflow).sort()
  if (!isDeepStrictEqual(described, Object.keys(revisions).sort())) throw Error('COMPOSITION_MISMATCH components')
  for (const [name, { bundle: { plan }, bindings: { bindings: choices } }] of workflows) {
    const { provides, requires } = components[name]
    const required = plan.nodes.flatMap(calls)
      .filter(({ operation }) => operation.effects !== 'pure')
      .map(({ slot, operation }) => [slot, { contract: operation.contract, operation: operation.operation }])
    if (!isDeepStrictEqual(provides, [plan.provides]) || !isDeepStrictEqual(requires, Object.fromEntries(required)))
      throw Error('COMPOSITION_MISMATCH ' + name)
    for (const [slot, target] of Object.entries(bindings[name] ?? {})) {
      const choice = choices.find(binding => binding.slot === slot)
      if (choice?.workflow !== (isWorkflow(target) ? revisions[target] : undefined))
        throw Error('COMPOSITION_MISMATCH ' + name + '.' + slot)
    }
  }
  // The composition has no cycle, so every chain of calls ends.
  const depths = new Map()
  function depth(name) {
    if (!depths.has(name)) depths.set(name,
      1 + Math.max(0, ...Object.values(bindings[name] ?? {}).filter(isWorkflow).map(depth)))
    return depths.get(name)
  }
  if (depth(root) > WORKFLOW_DEPTH) throw Error('WORKFLOW_DEPTH')
}
