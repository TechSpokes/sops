import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { deploymentRevision } from './package.mjs'

const read = path => readFileSync(new URL('../examples/' + path, import.meta.url))
const pin = data => 'sha256-' + createHash('sha256').update(data).digest('hex')
const bytes = value => Buffer.from(JSON.stringify(value))

export function packageExample(name) {
  if (!['coffee-shop', 'repeated-review'].includes(name)) throw Error('UNKNOWN_EXAMPLE')
  const { plan, revision } = JSON.parse(read('plans/' + name + '.json'))
  const { engine, matrix } = JSON.parse(read('profiles/matrix.json'))
  const { requirements } = matrix.find(row => row.plan === name && row.expected === 'ok')
  const manifest = { schemaVersion: '1.0.0', planRevision: revision, files: [] }
  const files = new Map()
  function add(role, path, data) {
    const integrity = pin(data)
    manifest.files.push({ role, path, integrity })
    files.set(path, data)
    return integrity
  }
  add('workflow', 'workflow.json', bytes(JSON.parse(read('workflows/' + name + '.json'))))
  add('catalog', 'catalog.json', read('plans/catalog.json'))
  add('dependencies', 'dependencies.json', read('plans/dependencies.json'))
  add('payload', 'payload.json', read('plans/payloads.json'))
  add('requirements', 'requirements.json', bytes(requirements))
  const configuration = add('asset', 'config.json', bytes({}))
  const slots = new Map(plan.nodes.filter(n => n.slot).map(n => [n.slot, n.operation]))
  const bindings = Array.from(slots, ([slot, operation]) => ({
    slot, operation, adapter: 'org.example.fixture', implementation: pin('fixture-1'), configuration
  }))
  add('bindings', 'bindings.json', bytes({ schemaVersion:'1.0.0', bindings }))
  return { manifest, files, engine, deployment: deploymentRevision(manifest, files, revision) }
}
