import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, readdirSync, lstatSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const files = [
  'LICENSE','conformance/replay.json','tools/recovery.mjs','tools/consume.mjs',
  'docs/distribution.md','docs/profiles.md','docs/plans.md','docs/execution.md',
  ...['binding','checkpoint','composition','execution','plan','profiles','resource-lock','workflow']
    .map(name => 'schemas/' + name + '/1.0.0.schema.json'),
  ...['coffee-shop','repeated-review'].flatMap(name =>
    ['examples/workflows/' + name + '.json', 'examples/workflows/' + name + '.yaml', 'examples/plans/' + name + '.json']),
  'examples/plans/catalog.json','examples/plans/dependencies.json','examples/plans/payloads.json',
  'examples/profiles/matrix.json','conformance/branch.json','conformance/transitions.json'
].sort()
export const legacyFiles = Object.freeze(files)
// Released sources never change. Work on the live tree cannot alter a release.
export const released = new URL('../releases/1.1.0/',import.meta.url)
const digest = data => createHash('sha256').update(data).digest('hex')

// Input allowlist is fixed. Never treat manifest entries as filesystem paths.
export function buildDistribution(directory) {
  mkdirSync(directory)
  const sha256 = {}
  for (const name of files) {
    const data = readFileSync(new URL(name, released), 'utf8').replaceAll('\r\n','\n')
    const target = join(directory,name)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target,data,{flag:'wx'})
    sha256[name] = digest(data)
  }
  const manifest = JSON.stringify({ format:'1.0.0', sha256 },null,2) + '\n'
  writeFileSync(join(directory,'manifest.json'),manifest,{flag:'wx'})
  return digest(manifest)
}

export function verifyDistribution(directory, trustedDigest) {
  const expected = new Set([...files,'manifest.json'])
  function inspect(prefix) {
    for (const entry of readdirSync(join(directory,prefix),{withFileTypes:true})) {
      const path = prefix + entry.name
      if (entry.isDirectory() && files.some(name => name.startsWith(path + '/'))) inspect(path + '/')
      else if (!entry.isFile() || !expected.delete(path)) throw Error('UNEXPECTED_ENTRY ' + path)
    }
  }
  if (!lstatSync(directory).isDirectory()) throw Error('INVALID_DIRECTORY')
  inspect('')
  if (expected.size) throw Error('MISSING_ENTRY ' + [...expected][0])
  const raw = readFileSync(join(directory,'manifest.json'))
  if (digest(raw) !== trustedDigest) throw Error('MANIFEST_DRIFT')
  const { format, sha256 } = JSON.parse(raw)
  if (format !== '1.0.0' || JSON.stringify(Object.keys(sha256).sort()) !== JSON.stringify(files))
    throw Error('INVALID_DISTRIBUTION')
  for (const name of files) {
    if (digest(readFileSync(join(directory,name))) !== sha256[name]) throw Error('RESOURCE_DRIFT ' + name)
  }
  return files.length
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , command, directory, pin] = process.argv
  if (command === 'build') console.log(buildDistribution(directory))
  else if (command === 'verify') console.log(verifyDistribution(directory,pin))
  else throw Error('Expected build DIRECTORY or verify DIRECTORY DIGEST')
}
