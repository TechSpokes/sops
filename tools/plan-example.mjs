import { readFileSync } from 'node:fs'
import { published } from './checks.mjs'

export const planExample = (directory = 'plans') => loadDependencies(new URL('../examples/' + directory + '/', import.meta.url))

// Read the catalog, the lock and its one payload file from a directory URL.
// The published checks are at hand for a lock that names them.
export function loadDependencies(directory) {
  const read = name => readFileSync(new URL(name + '.json', directory))
  const { lock, catalogIntegrity } = JSON.parse(read('dependencies'))
  return { lock, catalogIntegrity, catalog: JSON.parse(read('catalog')),
    sources: new Map([[lock.resources[0].retrieval, read('payloads')], [published.entry.retrieval, published.bytes]]) }
}
