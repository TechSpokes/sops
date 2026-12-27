import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { deploymentRevision } from './package.mjs'
import { fixtureProvider } from './provider-example.mjs'

const read = path => readFileSync(new URL('../examples/' + path, import.meta.url))
const pin = data => 'sha256-' + createHash('sha256').update(data).digest('hex')
const bytes = value => Buffer.from(JSON.stringify(value))

export function packageExample(name, version = '1') {
  if (!['coffee-shop', 'repeated-review', 'advanced'].includes(name)) throw Error('UNKNOWN_EXAMPLE')
  const { plan, revision } = JSON.parse(read('plans/' + name + '.json'))
  const { engine, matrix } = JSON.parse(read('profiles/matrix.json'))
  const advanced = name === 'advanced'
  const requirements = advanced
    ? { schemaVersion:'1.0.0', profiles:{}, extensions:{}, revision }
    : matrix.find(row => row.plan === name && row.expected === 'ok').requirements
  if (advanced) {
    engine.extensions['org.sops.workflow'] = '1.1.0'
    Object.assign(engine.profiles, { messaging:'1.0.0', human:'1.0.0' })
  }
  const manifest = { schemaVersion: '1.0.0', planRevision: revision, files: [] }
  const files = new Map()
  function add(role, path, data) {
    const integrity = pin(data)
    manifest.files.push({ role, path, integrity })
    files.set(path, data)
    return integrity
  }
  if (advanced) add('workflow', 'workflow.yaml', Buffer.from(read('workflows/advanced.yaml').toString().replaceAll('\r\n','\n')))
  else add('workflow', 'workflow.json', bytes(JSON.parse(read('workflows/' + name + '.json'))))
  add('catalog', 'catalog.json', read('plans/catalog.json'))
  add('dependencies', 'dependencies.json', read('plans/dependencies.json'))
  add('payload', 'payload.json', read('plans/payloads.json'))
  add('requirements', 'requirements.json', bytes(requirements))
  add('asset', 'config.json', bytes({}))
  const provider = fixtureProvider(JSON.parse(read('plans/catalog.json')), version)
  add('bindings', 'bindings.json', bytes(provider.bind({ plan })))
  return { manifest, files, engine, deployment: deploymentRevision(manifest, files, revision) }
}
