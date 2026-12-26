import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseDocument } from 'yaml'
import { compilePlan } from './plan.mjs'
import { checkProfiles } from './profiles.mjs'
import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const schema = JSON.parse(readFileSync(new URL('../schemas/package/1.0.0.schema.json', import.meta.url)))
const valid = new Ajv({ ownProperties: true }).compile(schema)
const digest = bytes => 'sha256-' + createHash('sha256').update(bytes).digest('hex')

// Input is an already isolated byte map. No filesystem paths are opened here.
export function deploymentRevision(manifest, files, compiledRevision) {
  if (!valid(manifest)) throw Error('INVALID_PACKAGE')
  if (manifest.planRevision !== compiledRevision) throw Error('PLAN_MISMATCH')
  const roles = new Set()
  const paths = new Set()
  const entries = []
  for (const { role, path, integrity } of manifest.files) {
    if (path === 'package.json' || paths.has(path) ||
        /(^|\/)(con|prn|aux|nul|com[1-9]|lpt[1-9])([./]|$)/.test(path))
      throw Error('INVALID_PATH ' + path)
    if (roles.has(role) && !['asset', 'payload'].includes(role)) throw Error('DUPLICATE_ROLE ' + role)
    const bytes = files.get(path)
    if (!(bytes instanceof Uint8Array) || digest(bytes) !== integrity) throw Error('RESOURCE_DRIFT ' + path)
    paths.add(path)
    roles.add(role)
    entries.push([path, role, integrity])
  }
  for (const role of ['workflow','catalog','dependencies','payload','requirements','bindings']) {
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
  entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  return digest(JSON.stringify(['sops.package', manifest.schemaVersion, compiledRevision, entries]))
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
export function preparePackage({ manifest, files }, trustedRevision, engine) {
  const deployment = deploymentRevision(manifest, files, manifest.planRevision)
  if (deployment !== trustedRevision) throw Error('UNTRUSTED_DEPLOYMENT')
  const roles = new Map()
  const payloads = new Map()
  const assets = new Map()
  for (const { role, path, integrity } of manifest.files) {
    const bytes = Uint8Array.from(files.get(path))
    if (role === 'payload') {
      json(bytes)
      if (payloads.has(integrity)) throw Error('AMBIGUOUS_PAYLOAD')
      payloads.set(integrity, bytes)
    } else if (role === 'asset') assets.set(integrity, bytes)
    else roles.set(role, bytes)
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
  const bundle = compilePlan(decode(roles.get('workflow')), {
    ...deps, catalog: json(roles.get('catalog')), sources
  })
  if (bundle.revision !== manifest.planRevision) throw Error('PLAN_MISMATCH')
  const requirements = json(roles.get('requirements'))
  const profiles = checkProfiles(bundle, engine, requirements)
  return { deployment, bundle, requirements, profiles, bindings: json(roles.get('bindings')), assets }
}
