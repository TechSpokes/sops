import { createHash } from 'node:crypto'

const digest = bytes => 'sha256-' + createHash('sha256').update(bytes).digest('hex')

// Synthetic registry, independent of the application under test.
export function fixtureProvider(catalog, version = '1') {
  const adapter = 'org.example.fixture'
  const bytes = Buffer.from('fixture-' + version)
  const implementation = digest(bytes)
  const config = Buffer.from('{}')
  const configuration = digest(config)
  const provider = { bytes, operations: structuredClone(catalog),
    accepts: data => Buffer.from(data).equals(config) }
  const registry = new Map([[adapter, new Map([[implementation, provider]])]])
  const assets = new Map([[configuration, Buffer.from(config)]])
  function bind({ plan }) {
    const slots = new Map(plan.nodes.flatMap(n => n.parallel ? Object.values(n.parallel) : n.slot ? [n] : [])
      .map(n => [n.slot, n.operation]))
    const bindings = Array.from(slots, ([slot, operation]) =>
      ({ slot, operation: structuredClone(operation), adapter, implementation, configuration }))
    return { schemaVersion: '1.0.0', bindings }
  }
  return { registry, assets, bind, provider }
}
