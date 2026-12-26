import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readWorkflow } from '../tools/workflow.mjs'

const source = readFileSync(new URL('../examples/workflows/coffee-payment.yaml', import.meta.url), 'utf8')

test('coffee payment has equivalent YAML and JSON paths', () => {
  const doc = readWorkflow(source)
  assert.deepEqual(readWorkflow(JSON.stringify(doc)), doc)
  assert.equal(doc.steps[doc.start].success, 'recordOrder')
  assert.equal(doc.steps[doc.start].error, 'paymentFailed')
})

for (const [pattern, replacement, reason] of [
  ['call: payment', 'call: missing', /UNKNOWN_SLOT/],
  ['success: recordOrder', 'success: missing', /UNKNOWN_TARGET/],
  ['fail: declined', 'fail: typo', /UNKNOWN_ERROR/],
  ['payload: { value: { reason: declined } }', 'payload: { from: /steps/validatePayment/output }', /OUTPUT_UNAVAILABLE/],
  ['call: payment', 'call: payment, extra', /INVALID_WORKFLOW/],
  ['schemaVersion: "1.0.0"', 'schemaVersion: "2.0.0"', /INVALID_WORKFLOW/],
  ['start: validatePayment', 'start: complete\nstart: validatePayment', /DUPLICATE_KEY/]
]) test('reject ' + replacement, () => assert.throws(() => readWorkflow(source.replace(pattern, replacement)), reason))
