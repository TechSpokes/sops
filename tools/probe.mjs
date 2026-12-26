import { isDeepStrictEqual } from 'node:util'

// Offline probe for the example's instrumented request/reply adapters.
// The host supplies grants and owns the effect log. Never run against live services.
export async function probe(binding, adapter, input, { grants, key, signal } = {}) {
  const { spec } = binding
  if (!binding.acceptsInput(input)) throw Error('INPUT')
  if (!spec.permissions.every(permission => grants?.has(permission))) throw Error('DENIED')
  if (spec.idempotency === 'keyed' && (typeof key !== 'string' || !key)) throw Error('MISSING_KEY')
  if (signal?.aborted) throw Error('CANCELLED')
  const observed = []
  let forbidden = false
  const result = await adapter({
    operation: spec.operation, input: structuredClone(input), key, signal,
    effect(kind) {
      if (spec.cancellation === 'cooperative' && signal?.aborted) throw Error('CANCELLED')
      if (!['read', 'write'].includes(kind) || spec.effects === 'none' ||
          (kind === 'write' && spec.effects !== 'write')) {
        forbidden = true
        throw Error('EFFECT')
      }
      observed.push(kind)
    }
  })
  if (forbidden) throw Error('EFFECT')
  if (spec.cancellation === 'cooperative' && signal?.aborted) throw Error('CANCELLED')
  if (result?.kind === 'success' && !Object.hasOwn(result, 'code')) {
    if (!binding.acceptsOutput(result.value)) throw Error('OUTPUT')
  } else if (result?.kind === 'error') {
    if (typeof result.code !== 'string' || !binding.acceptsError(result.code, result.value)) throw Error('ERROR_PAYLOAD')
  } else throw Error('OUTCOME')
  return { result: structuredClone(result), observed }
}

// The example's record operation promises one write and a stable receipt per key.
export async function probeRecord(binding, adapter, input, context) {
  const first = await probe(binding, adapter, input, context)
  const replay = await probe(binding, adapter, input, context)
  if (first.result.kind !== 'success' || !isDeepStrictEqual(first.result, replay.result) ||
      first.observed.filter(x => x === 'write').length !== 1 || replay.observed.includes('write')) {
    throw Error('REPLAY')
  }
  return first.result
}
