// S2 canonical JSON shared by compilation and history verification.
import { createHash } from 'node:crypto'

export function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])]))
  }
  return value
}

export const digest = value => 'sha256-' + createHash('sha256').update(JSON.stringify(ordered(value))).digest('hex')
