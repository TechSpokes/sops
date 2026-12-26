import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

type Input = {
  plan: { yes: string, no: string }
  prior: { step: string }
  event: { approved: unknown }
}

function transition({ plan, prior, event }: Input) {
  assert.equal(prior.step, 'decide')
  if (typeof event.approved !== 'boolean') {
    return { state: prior, effects: [], errors: ['EXPECTED_BOOLEAN'] }
  }
  const step = event.approved ? plan.yes : plan.no
  assert.equal(typeof step, 'string')
  return { state: { step }, effects: [], errors: [] }
}

const suite = JSON.parse(readFileSync(0, 'utf8'))
assert.equal(suite.version, '1.0.0')
assert.ok(suite.cases.length)
for (const example of suite.cases) {
  assert.deepStrictEqual(transition(example), example.expected, example.id)
}
const approved = suite.cases.find(({ id }: { id: string }) => id === 'approved')
assert.deepStrictEqual(transition(suite.negative), approved.expected)
assert.notDeepStrictEqual(transition(suite.negative), suite.negative.expected)
console.log('TypeScript passed', suite.cases.length, 'cases and detected divergence')
