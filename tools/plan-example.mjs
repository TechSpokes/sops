import { readFileSync } from 'node:fs'

export function planExample(directory = 'plans') {
  const read = name => readFileSync(new URL('../examples/' + directory + '/' + name + '.json', import.meta.url))
  const { lock, catalogIntegrity } = JSON.parse(read('dependencies'))
  return { lock, catalogIntegrity, catalog: JSON.parse(read('catalog')),
    sources: new Map([[lock.resources[0].retrieval, read('payloads')]]) }
}
