import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const files = [
  'LICENSE',
  ...['binding','checkpoint','composition','execution','plan','profiles','resource-lock','workflow']
    .map(name => 'schemas/' + name + '/1.0.0.schema.json'),
  ...['coffee-shop','repeated-review'].flatMap(name =>
    ['examples/workflows/' + name + '.json', 'examples/workflows/' + name + '.yaml', 'examples/plans/' + name + '.json']),
  'examples/plans/catalog.json','examples/plans/dependencies.json','examples/plans/payloads.json',
  'examples/profiles/matrix.json','conformance/branch.json','conformance/transitions.json'
].sort()
const digest = data => createHash('sha256').update(data).digest('hex')

// Input allowlist is fixed. Never treat manifest entries as filesystem paths.
export function buildDistribution(directory) {
  mkdirSync(directory)
  const sha256 = {}
  for (const name of files) {
    const data = readFileSync(new URL('../' + name, import.meta.url), 'utf8').replaceAll('\r\n','\n')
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
