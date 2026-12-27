// Standalone offline consumer for the fixed replay vocabulary. Verify the
// manifest with a trusted external verifier before executing this file.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { transition } from './recovery.mjs'

const load = name => JSON.parse(readFileSync(new URL('../' + name + '.json',import.meta.url)))
const suite = load('conformance/replay')
assert.equal(suite.version,'1.0.0')
function replay({ plan, input, observations }) {
  assert.ok(['coffee-shop','repeated-review'].includes(plan))
  const { nodes, start } = load('examples/plans/' + plan).plan
  const context = { input, steps:Object.create(null) }
  const calls = []
  let cursor = 0
  function bind(binding) {
    if ('value' in binding) return binding.value
    if (binding.object) return Object.fromEntries(Object.entries(binding.object).map(([k,v]) => [k,bind(v)]))
    return binding.from.split('/').slice(1).reduce((obj,key) => {
      assert.ok(Object.hasOwn(obj,key))
      return obj[key]
    },context)
  }
  let id = start
  for (let count=0; count<nodes.length; count++) {
    const node = nodes.find(n => n.id === id)
    if (!node.slot) {
      assert.equal(cursor,observations.length)
      return node.fail ? { calls,error:node.fail,payload:bind(node.payload) } : { calls,output:bind(node.return) }
    }
    const value = bind(node.input)
    const inputs = node.map ? value : [value]
    assert.ok(Array.isArray(inputs))
    for (const item of inputs) calls.push([id,item])
    const outputs = []
    let failed = false
    for (let i=0;i<inputs.length;i++) {
      const event = observations[cursor++]
      assert.equal(event.step,id)
      const index = node.map ? event.index : 0
      assert.ok(Number.isInteger(index) && index>=0 && index<inputs.length)
      if (Object.hasOwn(outputs,index)) throw Error('DUPLICATE_ITEM')
      if (event.error) {
        assert.ok(Object.hasOwn(node.operation.errors,event.error))
        failed = true
      } else assert.ok(Object.hasOwn(event,'output'))
      outputs[index] = event.output
    }
    if (!failed) context.steps[id] = { output:node.map ? outputs : outputs[0] }
    id = failed ? node.error : node.success
  }
  throw Error('NON_TERMINATING_TRACE')
}

for (const example of suite.cases) {
  assert.deepEqual(replay(example),example.expected)
  assert.deepEqual(replay(structuredClone(example)),example.expected)
}
const bad = suite.negative
const duplicate = structuredClone(suite.cases[bad.caseIndex])
duplicate.observations[bad.observation].index = bad.replaceIndex
assert.throws(() => replay(duplicate), { message:bad.expected })

const vectors = load('conformance/transitions').cases
let state
for (const id of suite.writeTrace) {
  const { prior,event,expected } = vectors.find(v => v.id === id)
  state ??= prior
  assert.deepEqual(state,prior)
  let result
  try { result = { ...transition(state,event),errors:[] } }
  catch (error) { result = { state,effects:[],errors:[error.message] } }
  assert.deepEqual(result,expected)
  state = JSON.parse(JSON.stringify(result.state))
}
console.log('Replay passed including uncertain writes and duplicate rejection')
