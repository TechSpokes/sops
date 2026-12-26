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
    if (paths.has(path) || /(^|\/)(con|prn|aux|nul|com[1-9]|lpt[1-9])([./]|$)/.test(path))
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
