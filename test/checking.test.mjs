import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { exampleReports, inspect, render } from '../tools/check.mjs'
import { compile, compilePlan } from '../tools/plan.mjs'
import { endings, renderEndings } from '../tools/endings.mjs'
import { lint } from '../tools/lint.mjs'
import { planExample } from '../tools/plan-example.mjs'
import { readWorkflow } from '../tools/workflow.mjs'
import { source as advanced } from '../tools/advanced-example.mjs'
import { vectors as checking } from '../tools/checking-example.mjs'
import { deps, document, documents, source } from '../tools/support-example.mjs'

const reports = JSON.parse(readFileSync(new URL('../conformance/reports.json', import.meta.url)))
const from = pointer => ({ from: pointer })
const literal = value => ({ value })
const locked = deps()
const build = steps => compilePlan(JSON.stringify(document(steps)), locked)
const { route } = documents
const done = { return: { object: { result: literal('x'), detail: literal(null) } } }
const changed = (name, edit) => {
  const steps = structuredClone(documents[name])
  edit(steps)
  return steps
}

test('reports of all example workflows match the committed file', () => {
  assert.deepEqual(exampleReports(), reports)
  assert.deepEqual(reports['support/workflow.yaml'].diagnostics, [])
})

test('the vectors of the exact rules are up to date', () => {
  assert.deepEqual(checking(), JSON.parse(readFileSync(new URL('../conformance/checking.json', import.meta.url))))
})

test('bindings that can never succeed are errors with a source line', () => {
  for (const [value, code] of [['true', 'TYPE_MISMATCH'], [0, 'TYPE_MISMATCH'], [null, 'TYPE_MISMATCH']])
    assert.throws(() => build({ go: { decide: literal(value), then: 'end', else: 'end' }, end: done }), { code })
  assert.throws(() => build({ go: { route: literal(1), cases: { x: 'end' }, else: 'end' }, end: done }), { code: 'TYPE_MISMATCH' })
  for (const [edit, code, pointer] of [
    [s => { s.go.input = { object: { order: from('/input/order') } } }, 'MISSING_PROPERTY', '/steps/go/input/object'],
    [s => { s.go.input.object.more = literal(1) }, 'EXTRA_PROPERTY', '/steps/go/input/object'],
    [s => { s.go.input.object.amount = from('/input/order') }, 'TYPE_MISMATCH', '/steps/go/input/object/amount/from'],
    [s => { s.go.input.object.amount = from('/input/total') }, 'MISSING_PATH', '/steps/go/input/object/amount/from'],
    [s => { s.end.return.object.detail = from('/steps/go/outcome/colour') }, 'MISSING_PATH', '/steps/end/return/object/detail/from']
  ]) assert.throws(() => build(changed('call', edit)), { code, pointer })

  const text = source.replace('amount: { from: /input/amount }', 'amount: { from: /input/order }')
  const line = 1 + text.split('\n').findIndex(row => row.includes('amount: { from: /input/order }'))
  assert.throws(() => compile(text, locked, 'workflow.yaml'), { code: 'TYPE_MISMATCH', file: 'workflow.yaml', line })
})

test('frozen versions still compile and only list the same problem', () => {
  const doc = readWorkflow(advanced)
  doc.steps.route.decide = literal('true')
  const text = JSON.stringify(doc)
  const { bundle, diagnostics } = compile(text, planExample())
  assert.equal(compilePlan(text, planExample()).revision, bundle.revision)
  assert.deepEqual(diagnostics.filter(d => d.status === 'incompatible'),
    [{ status: 'incompatible', location: '/steps/route/decide/value', code: 'TYPE_MISMATCH' }])
})

test('values from several edges are errors only if none of them can fit', () => {
  const read = pointer => compile(JSON.stringify(document(changed('call', s => {
    s.end = { route: from(pointer), cases: { success: 'done' }, else: 'done' }
    s.done = done
  }))), locked).diagnostics
  assert.deepEqual(read('/steps/go/outcome/edge'), [])
  assert.deepEqual(read('/steps/go/outcome/code').map(d => [d.status, d.code]), [['runtime', 'OPTIONAL_PATH']])
  assert.throws(() => read('/steps/go/outcome/value'), { code: 'TYPE_MISMATCH' })
})

const codes = steps => lint(build(steps), locked.sources).map(w => w.code + ' ' + w.pointer)

test('lints point at logic that cannot matter', () => {
  assert.deepEqual(codes({ go: { decide: literal(true), then: 'end', else: 'end' }, end: done }),
    ['SAME_TARGET /steps/go', 'CONSTANT_DECISION /steps/go/decide'])
  assert.deepEqual(codes({ go: { route: literal('x'), cases: { x: 'end' } }, end: done }), ['CONSTANT_DECISION /steps/go/route'])
  assert.deepEqual(codes(changed('approval', s => { s.end = done })), ['SAME_TARGET /steps/go'])
  // Reading the outcome or the entry record gives the edges a meaning.
  assert.deepEqual(codes(documents.approval), [])
  assert.deepEqual(codes(changed('approval', s => { s.end.return.object.detail = from('/entry/edge') })), [])
  assert.deepEqual(codes(changed('routeCovered', s => { s.choose.else = 'b' })), ['UNREACHABLE_ELSE /steps/choose/else'])
  assert.deepEqual(codes(route), [])
  assert.deepEqual(codes(documents.parallel), ['WRITE_IN_REQUIRE_ALL /steps/go'])
  assert.deepEqual(codes(documents.requireAll), [])
})

test('a collected result needs a decision that looked at it', () => {
  const collect = changed('collect', s => {
    s.go.success = 'end'
    s.go.error = s.go.fault = 'failed'
    s.end.return.object.detail = from('/steps/go/output')
    s.failed = done
  })
  assert.deepEqual(codes(collect), ['UNCHECKED_COLLECT /steps/end/return'])
  const checked = structuredClone(collect)
  checked.go.success = 'look'
  checked.look = { route: from('/steps/go/output/0/kind'), cases: { success: 'end' }, else: 'failed' }
  assert.deepEqual(codes(checked), [])
  // An unrelated decision does not help.
  checked.look.route = from('/input/message')
  assert.deepEqual(codes(checked), ['UNCHECKED_COLLECT /steps/end/return'])
})

test('a failure after a possible write is marked', () => {
  const coffee = reports['workflows/coffee-shop.yaml'].endings
  const find = step => coffee.find(entry => entry.step === step)
  assert.deepEqual(find('serviceFailed'), { step: 'serviceFailed', kind: 'FAIL', code: 'unavailable', always: ['validatePayment'],
    may: ['recordOrder', 'printReceipt', 'registerTicket', 'prepareBeverage', 'brew'], mark: 'FAIL_AFTER_WRITE' })
  assert.equal(find('paymentFailed').mark, undefined)
  assert.equal(find('complete').always.length, 7)
  assert.match(renderEndings([find('paymentFailed')]), /^paymentFailed {3}FAIL declined {3}always: nothing {3}may: nothing\n$/)
  assert.match(render(reports['workflows/advanced.yaml']), /UNCHECKED_COLLECT \/steps\/complete\/return/)

  const loop = endings(build(documents.loop))
  assert.deepEqual(loop, [{ step: 'end', kind: 'RETURN', always: [], may: ['go'] }])
})

test('endings of 200 steps do not depend on the number of paths', () => {
  const steps = { end: done }
  for (let i = 0; i < 200; i++) steps['s' + i] = { decide: literal(true), then: i < 198 ? 's' + (i + 2) : 'end', else: i < 199 ? 's' + (i + 1) : 'end' }
  steps.s0 = { call: 'triage', input: { object: { message: from('/input/message') } }, success: 's1', error: 's2', fault: 's2' }
  const bundle = compilePlan(JSON.stringify(document(steps, 's0')), locked)
  const started = performance.now()
  assert.deepEqual(endings(bundle), [{ step: 'end', kind: 'RETURN', always: [], may: ['s0'] }])
  assert.ok(performance.now() - started < 2000)
})
