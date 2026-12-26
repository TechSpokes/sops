import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, readBinding } from '../tools/bindings.mjs'

const edge = (target, produces = true) => ({ target, produces })
const graph = {
  start: 'load',
  steps: {
    load: { exits: [edge('choose')] },
    choose: { exits: [edge('left', false), edge('right', false)] },
    left: { exits: [edge('finish')] },
    right: { exits: [edge('finish')] },
    finish: { terminal: true, exits: [], reads: ['/steps/load/output/id'] }
  }
}

test('join retains only outputs available through every predecessor', () => {
  assert.deepEqual(analyze(graph).finish, ['load'])
  const copy = structuredClone(graph)
  copy.steps.finish.reads.push('/steps/left/output')
  assert.throws(() => analyze(copy), { code: 'OUTPUT_UNAVAILABLE', location: '/steps/finish/reads/1' })
})

test('success and failure edges with the same target have distinct guarantees', () => {
  const copy = structuredClone(graph)
  copy.steps.load.exits.push(edge('choose', false))
  assert.throws(() => analyze(copy), { code: 'OUTPUT_UNAVAILABLE' })
})

for (const [code, change] of [
  ['UNKNOWN_TARGET', steps => { steps.left.exits[0].target = 'absent' }],
  ['UNREACHABLE', steps => { steps.choose.exits.pop() }],
  ['INVALID_EXIT', steps => { steps.left.exits = [] }],
  ['CYCLE_UNSUPPORTED', steps => { steps.right.exits.push(edge('choose')) }]
]) {
  test(code, () => {
    const copy = structuredClone(graph)
    change(copy.steps)
    assert.throws(() => analyze(copy), { code })
  })
}

test('null, false, zero and empty strings survive. Missing fields are errors', () => {
  const data = { 'a/b~': [null, false, 0, ''] }
  for (const [i, value] of data['a/b~'].entries()) {
    assert.equal(readBinding({ from: '/a~1b~0/' + i }, data), value)
    assert.equal(readBinding({ value }, data), value)
  }
  for (const from of ['/a~1b~0/4','/a~1b~0/01','/a~1b~0/length','/constructor']) {
    assert.throws(() => readBinding({ from }, data), { code: 'MISSING_VALUE' })
  }
  assert.throws(() => readBinding({ from: '/~2' }, data), { code: 'INVALID_POINTER' })
  assert.throws(() => readBinding({ from: '', value: null }, data), { code: 'INVALID_BINDING' })
})
