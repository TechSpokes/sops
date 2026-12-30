// The standard pure checks. An engine evaluates them itself. See docs/checks.md.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const bytes = readFileSync(new URL('../schemas/checks/1.0.0.schema.json', import.meta.url))
const id = JSON.parse(bytes).$id
// Copy the operations into a catalog and the entry into a resource lock.
export const contract = JSON.parse(readFileSync(new URL('../contracts/checks/1.json', import.meta.url)))
export const published = { bytes, entry: { alias: 'org.example.sops.checks', id, retrieval: id,
  dialect: 'https://json-schema.org/draft/2020-12/schema', version: '1.0.0', imports: [],
  integrity: 'sha256-' + createHash('sha256').update(bytes).digest('hex') } }

const evaluators = {
  integerAtLeast: ({ value, than }) => value >= than,
  integerEquals: ({ value, than }) => value === than,
  integerGreaterThan: ({ value, than }) => value > than,
  isEmpty: ({ value }) => (typeof value === 'object' ? Object.keys(value) : value).length === 0,
  stringEquals: ({ value, than }) => value === than
}

// Only the published operations with the published schemas may be pure.
export function verifyCheck(operation, lock) {
  if (!contract.some(known => isDeepStrictEqual(known, operation)) ||
      !lock.resources.some(entry => entry.id === id && entry.integrity === published.entry.integrity))
    throw Error('UNKNOWN_PURE_OPERATION ' + operation.operation)
}

// The caller has validated the input against the contract.
export const evaluateCheck = ({ operation }, input) => ({ result: evaluators[operation](input) })
