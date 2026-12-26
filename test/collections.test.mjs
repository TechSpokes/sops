import test from 'node:test'
import assert from 'node:assert/strict'
import Ajv from 'ajv/dist/2020.js'
import { createMap, createParallel } from '../tools/map.mjs'
import { flattenOne, reduceOrdered, loop } from '../tools/aggregate.mjs'

const binding = type => ({
  spec: { output: { type }, errors: { busy: { type: 'string' } } },
  acceptsInput: Number.isInteger,
  acceptsOutput: x => type === 'array' ? Array.isArray(x) : typeof x === type,
  acceptsError: (code, value) => code === 'busy' && typeof value === 'string'
})
const numbers = binding('number')
const options = { scope: ['run', 0, 'review'], failureMode: 'collect', maxConcurrency: 2 }
const success = (task, value = task.item) => ({ ...task, outcome: { kind: 'success', value } })
const fail = (task, effect = 'notStarted') => ({ ...task,
  outcome: { kind: 'error', code: 'busy', value: 'later', effect, retryable: true } })
const validates = model => assert.ok(new Ajv().compile(model.outputSchema)(model.result()))

test('collect keeps typed failures, unknown effects and successes in input order', () => {
  const m = createMap(numbers, [1,2,3], options)
  const [a,b] = m.dispatch()
  m.observe(fail(b, 'unknown'))
  const [c] = m.dispatch()
  m.observe(success(c))
  assert.throws(() => m.result(), /INCOMPLETE/)
  m.observe(fail(a))
  assert.deepEqual(m.result(), [
    { kind: 'error', code: 'busy', value: 'later' },
    { kind: 'unresolved', reason: 'unknown' }, { kind: 'success', value: 3 }
  ])
  validates(m)
  assert.equal(m.stop('deadline'), false)
})

test('lost reply without an application error cannot authorize a retry', () => {
  const m = createMap(numbers, [1], { ...options, maxAttempts: 8 })
  const [task] = m.dispatch()
  m.observe({ ...task, outcome: { kind: 'unresolved' } })
  assert.deepEqual(m.dispatch(), [])
  assert.deepEqual(m.result(), [{ kind: 'unresolved', reason: 'unknown' }])
  assert.throws(() => m.observe(success(task)), /CONFLICT/)
})

for (const reason of ['cancel', 'deadline']) {
  test(reason + ' respects accepted results, uncertain in-flight work and unstarted slots', () => {
    const m = createMap(numbers, [1,2,3], options)
    const [a,b] = m.dispatch()
    m.observe(success(a))
    assert.ok(m.stop(reason))
    assert.equal(m.stop('cancel'), false)
    assert.equal(m.observe(success(b)), 'late')
    assert.deepEqual(m.dispatch(), [])
    assert.deepEqual(m.result(), [{ kind: 'success', value: 1 },
      { kind: 'unresolved', reason }, { kind: 'cancelled', reason }])
    validates(m)
    const strict = createMap(numbers, [1], { scope: ['run'] })
    strict.stop(reason)
    assert.throws(() => strict.result(), reason === 'cancel' ? /MAP_CANCELLED/ : /MAP_DEADLINE/)
  })
}

test('stop with a queued retry and an unreported member never invents success', () => {
  const m = createMap(numbers, [1,2], { ...options, maxAttempts: 2 })
  const [a,b] = m.dispatch()
  m.observe(fail(a))
  assert.equal(m.observe(fail(a)), 'duplicate')
  m.stop('cancel')
  assert.deepEqual(m.result().map(x => x.kind), ['cancelled','unresolved'])
  assert.equal(m.observe(success(b)), 'late')
})

test('strict failure stops admission, drains issued work and never publishes partial output', () => {
  const m = createMap(numbers, [1,2,3], { ...options, failureMode: 'requireAll' })
  const [a,b] = m.dispatch()
  m.observe(fail(a))
  assert.deepEqual(m.dispatch(), [])
  m.observe(success(b))
  assert.throws(() => m.result(), /MAP_FAILED/)
})

test('named heterogeneous branches preserve schema, names and nested values', () => {
  const branches = { words: { binding: binding('array'), item: 1 }, count: { binding: numbers, item: 2 } }
  for (const failureMode of ['requireAll','collect']) {
    const p = createParallel(branches, { ...options, failureMode })
    const [count, words] = p.dispatch()
    p.observe(success(words, [['one'],['two']]))
    p.observe(failureMode === 'collect' ? fail(count) : success(count))
    validates(p)
    const result = p.result()
    assert.deepEqual(failureMode === 'collect' ? result.words.value : result.words, [['one'],['two']])
    assert.equal(failureMode === 'collect' ? result.count.kind : result.count, failureMode === 'collect' ? 'error' : 2)
  }
  assert.throws(() => createParallel({}, options), /INVALID_BRANCH/)
})

test('flatten is explicit, reduces only one level and preserves input snapshots', () => {
  const m = createMap(binding('array'), [1,2], { ...options, failureMode: 'requireAll' })
  for (const t of m.dispatch()) m.observe(success(t, [[t.item]]))
  const result = m.result()
  assert.deepEqual(result, [[[1]],[[2]]])
  assert.deepEqual(flattenOne(result), [[1],[2]])
  result[0][0].push(4)
  assert.deepEqual(m.result(), [[[1]],[[2]]])
  assert.deepEqual(flattenOne([]), [])
  assert.throws(() => flattenOne([[1],2]), /EXPECTED_LISTS/)
})

test('ordered fold requires valid seed and every intermediate state', () => {
  const fold = items => reduceOrdered(items, 10, (a,b) => a-b, Number.isInteger)
  assert.equal(fold([]), 10)
  assert.equal(fold([2,3]), 5)
  assert.throws(() => fold([0.5,0.5]), /INVALID_STATE/)
  assert.throws(() => reduceOrdered([], null, () => 1, Number.isInteger), /INVALID_STATE/)
})

test('bounded loop checks the predicate before work and at the final boundary', () => {
  const args = { accepts: Number.isInteger, done: x => x >= 3, step: x => x+1, maxIterations: 3 }
  assert.deepEqual(loop(0,args), { kind: 'success', iterations: 3, state: 3 })
  assert.deepEqual(loop(-1,args), { kind: 'exhausted', iterations: 3, state: 2 })
  assert.equal(loop(3,{ ...args, maxIterations: 0 }).kind, 'success')
  assert.equal(loop(0,{ ...args, maxIterations: 0 }).kind, 'exhausted')
  assert.throws(() => loop(0,{ ...args, step: () => null }), /INVALID_STATE/)
  assert.throws(() => loop(0,{ ...args, done: () => 1 }), /INVALID_PREDICATE/)
  assert.throws(() => loop(0,{ ...args, maxIterations: Infinity }), /INVALID_BOUND/)
})

test('10,000 members with reversed batches, retries, stale and duplicate replies', () => {
  const inputs = Array.from({ length: 10000 }, (_, i) => i)
  const m = createMap(numbers, inputs, { ...options, failureMode: 'requireAll', maxConcurrency: 17, maxAttempts: 2 })
  let attempts = 0
  for (;;) {
    const tasks = m.dispatch()
    if (!tasks.length) break
    assert.ok(tasks.length <= 17)
    assert.deepEqual(m.dispatch(), [])
    for (const t of tasks.reverse()) {
      attempts++
      if (t.attempt === 1 && t.item % 10 === 0) m.observe(fail(t))
      else {
        if (t.attempt === 2) assert.equal(m.observe(success({ ...t, attempt: 1 })), 'stale')
        m.observe(success(t))
        assert.equal(m.observe(success(t)), 'duplicate')
      }
    }
  }
  assert.equal(attempts, 11000)
  assert.deepEqual(m.result(), inputs)
})
