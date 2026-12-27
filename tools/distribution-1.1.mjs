// Use a trusted checkout of this verifier. Never import code from the candidate.
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { legacyFiles, released } from './distribution.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const format = '1.1.0'
const digest = data => createHash('sha256').update(data).digest('hex')
const json = value => JSON.stringify(value, null, 2) + '\n'
const source = [
  ...legacyFiles, 'package-lock.json', 'docs/expanded.md', 'conformance/expanded.json',
  'conformance/advanced.json', 'examples/history.json', 'examples/plans/advanced.json',
  'examples/workflows/advanced.yaml', 'schemas/plan/1.1.0.schema.json', 'schemas/workflow/1.1.0.schema.json',
  ...['package','provider-bindings','history','signal'].map(n => 'schemas/' + n + '/1.0.0.schema.json'),
  ...['package','provider-bindings','history','advanced'].map(n => 'docs/' + n + '.md'),
  ...['consume-expanded','advanced','aggregate','bindings','canonical','checkpoint','history',
    'offline-resources','package','plan','profiles','provider-bindings','provider-example',
    'recovery-boundaries','workflow'].map(n => 'tools/' + n + '.mjs')
]

// Only descend through real directories. The manifest never supplies paths.
function walk(base, visit, prefix = '', directories) {
  const directory = join(base,prefix)
  if (!lstatSync(directory).isDirectory()) throw Error('INVALID_DIRECTORY ' + prefix)
  const names = readdirSync(directory).sort()
  if (!names.length) throw Error('EMPTY_DIRECTORY ' + prefix)
  for (const name of names) {
    const path = prefix + name
    const stat = lstatSync(join(base,path))
    if (stat.isDirectory()) {
      if (directories && !directories.has(path)) throw Error('UNEXPECTED_ENTRY ' + path)
      walk(base,visit,path + '/',directories)
    }
    else if (stat.isFile() && stat.nlink === 1) visit(path)
    else throw Error('UNSAFE_ENTRY ' + path)
  }
}

// Include the CommonJS runtime and licenses from npm ci, never the surrounding
// dependency tree. Pin the exact selected names and bytes independently of npm.
function runtime() {
  const files = new Map()
  const select = path => files.set(path,readFileSync(join(root,path)))
  for (const name of ['ajv','yaml','fast-uri','fast-deep-equal','json-schema-traverse','require-from-string']) {
    const base = 'node_modules/' + name + '/'
    select(base + 'package.json')
    select(base + (name === 'require-from-string' ? 'license' : 'LICENSE'))
    if (name !== 'ajv' && name !== 'yaml') select(base + 'index.js')
    const subdir = { ajv:'dist', yaml:'dist', 'fast-uri':'lib' }[name]
    if (subdir) walk(root, path => {
      if (/\.(js|json)$/.test(path)) select(path)
    }, base + subdir + '/')
  }
  const pin = digest(JSON.stringify([...files].map(([name,data]) => [name,digest(data)])))
  if (pin !== '4b9e782e2b3b603c7d4a070f87ab5ca2252532ec4d95cc812570a46156303439') throw Error('RUNTIME_DRIFT ' + pin)
  return files
}

export async function buildExpanded(directory) {
  const files = runtime()
  const { packageExample } = await import('./package-example.mjs')
  for (const name of source)
    files.set(name, readFileSync(new URL(name,released),'utf8').replaceAll('\r\n','\n'))
  // Packages and histories are rebuilt with the live tools. The pinned digest
  // therefore also proves that these tools still handle 1.0 and 1.1 unchanged.
  for (const name of ['coffee-shop','repeated-review','advanced','alternate']) {
    const { manifest, files:members, engine, deployment } = name === 'alternate'
      ? packageExample('advanced','2') : packageExample(name)
    if (name === 'advanced') {
      const { vectors } = await import('./advanced-example.mjs')
      files.set('conformance/deployed.json', json(vectors(deployment)))
    }
    const prefix = 'packages/' + name + '/'
    files.set('engines/' + name + '.json', json(engine))
    files.set(prefix + 'package.json', json(manifest))
    for (const [path,bytes] of members) files.set(prefix + path,bytes)
  }
  mkdirSync(directory)
  const sha256 = {}
  for (const name of [...files.keys()].sort()) {
    const target = join(directory,name)
    mkdirSync(dirname(target), { recursive:true })
    writeFileSync(target,files.get(name),{ flag:'wx' })
    sha256[name] = digest(files.get(name))
  }
  const manifest = json({ format, sha256 })
  writeFileSync(join(directory,'manifest.json'),manifest,{ flag:'wx' })
  return digest(manifest)
}

export function verifyExpanded(directory, trusted) {
  // Normalize a trailing separator before lstat. Authenticate the manifest
  // before descending into any candidate subtree, including extra directories.
  directory = resolve(directory)
  if (!lstatSync(directory).isDirectory()) throw Error('INVALID_DIRECTORY')
  const file = join(directory,'manifest.json')
  const stat = lstatSync(file,{ throwIfNoEntry:false })
  if (!stat) throw Error('MISSING_ENTRY manifest.json')
  if (!stat.isFile() || stat.nlink !== 1) throw Error('UNSAFE_ENTRY manifest.json')
  const raw = readFileSync(file)
  if (digest(raw) !== trusted) throw Error('MANIFEST_DRIFT')
  const manifest = JSON.parse(raw)
  if (manifest.format !== format || !manifest.sha256 ||
      !Object.hasOwn(manifest.sha256,'conformance/expanded.json')) throw Error('INVALID_DISTRIBUTION')
  const directories = new Set()
  for (const name of Object.keys(manifest.sha256)) {
    for (const slash of name.matchAll(/\//g)) directories.add(name.slice(0,slash.index))
  }
  const actual = new Set()
  walk(directory, name => actual.add(name), '', directories)
  actual.delete('manifest.json')
  for (const name of Object.keys(manifest.sha256))
    if (!actual.has(name)) throw Error('MISSING_ENTRY ' + name)
  for (const name of actual)
    if (!Object.hasOwn(manifest.sha256,name)) throw Error('UNEXPECTED_ENTRY ' + name)
  for (const name of actual) {
    if (digest(readFileSync(join(directory,name))) !== manifest.sha256[name])
      throw Error('RESOURCE_DRIFT ' + name)
  }
  return actual.size
}

if (import.meta.main) {
  const [command,directory,pin] = process.argv.slice(2)
  if (command === 'build') console.log(await buildExpanded(directory))
  else if (command === 'verify') console.log(verifyExpanded(directory,pin))
  else throw Error('Expected build DIRECTORY or verify DIRECTORY TRUSTED_DIGEST')
}
