import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { exampleReports, inspect, render, renderRejection } from '../tools/check.mjs'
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

const exact = checking()
const binding = Object.fromEntries(exact.bindings.map(vector => [vector.name, vector]))
// The findings of one vector in words, in the order of the file.
const found = name => binding[name].diagnostics.map(d => [d.status, d.code, ...(d.expected ?? []), ...(d.found ? ['not', ...d.found] : [])].join(' '))
const places = name => binding[name].diagnostics.filter(d => d.status === 'incompatible').map(d => d.location.slice('/binding/'.length))

test('every wrong field of a binding is reported, never the first alone', () => {
  const input = '/steps/go/input/object'
  const two = changed('call', s => { s.go.input.object = { order: from('/input/amount'), amount: from('/input/order') } })
  assert.throws(() => build(two), error => {
    assert.equal(error.code, 'WRONG_FIELDS')
    assert.equal(error.pointer, input)
    assert.match(error.message, /^WRONG_FIELDS \S+ at \S+: 2 fields are wrong: TYPE_MISMATCH .*; TYPE_MISMATCH /)
    // Canonical key order, although the document names `order` first.
    assert.deepEqual(error.findings.map(({ line, col, ...finding }) => finding), [
      { status: 'incompatible', location: input + '/amount/from', code: 'TYPE_MISMATCH', expected: ['integer'], found: ['string'] },
      { status: 'incompatible', location: input + '/order/from', code: 'TYPE_MISMATCH', expected: ['string'], found: ['integer'] }])
    assert.ok(error.findings.every(({ line, col }) => line > 0 && col > 0))
    assert.equal(renderRejection(error), '2 fields are wrong\n' + error.findings.map(f => 'TYPE_MISMATCH ' + f.location + ' at ' +
      error.file + ':' + f.line + ':' + f.col + ', expected ' + f.expected + ', found ' + f.found + '\n').join(''))
    return true
  })
  // One wrong field keeps its own code and place.
  assert.throws(() => build(changed('call', s => { s.go.input.object.amount = from('/input/order') })), error => {
    assert.deepEqual([error.code, error.pointer, error.findings.length], ['TYPE_MISMATCH', input + '/amount/from', 1])
    assert.match(error.message, /^TYPE_MISMATCH \S+ at \S+, expected integer, found string$/)
    return true
  })
  // Fields of several steps are held by the place that contains them all.
  const { rejections } = exact
  assert.deepEqual(Object.entries(rejections).filter(([, { error }]) => error === 'WRONG_FIELDS').map(([name, { pointer, findings }]) =>
    [name, pointer, findings.map(f => f.code)]), [
    ['two wrong fields', input, ['TYPE_MISMATCH', 'TYPE_MISMATCH']],
    ['three wrong fields', input, ['EXTRA_PROPERTY', 'MISSING_PATH', 'TYPE_MISMATCH']],
    ['wrong fields in two steps', '/steps', ['TYPE_MISMATCH', 'TYPE_MISMATCH']],
    ['wrong field and missing edge', '/steps/go', ['MISSING_ERROR_EDGE', 'TYPE_MISMATCH']]])
  assert.ok(Object.values(rejections).every(({ error, findings }) => (findings.length > 1) === (error === 'WRONG_FIELDS')))
  // Keys in canonical order: numbers by value, then the other keys.
  assert.deepEqual(places('two wrong fields'), ['object/a/from', 'object/b/from'])
  assert.deepEqual(places('three wrong fields with number keys'), ['object/2/value', 'object/10/from', 'object/c/from'])
  assert.deepEqual(found('missing, extra and wrong fields'), ['incompatible EXTRA_PROPERTY a b c not y z',
    'incompatible MISSING_PROPERTY b c not a y z', 'incompatible TYPE_MISMATCH string not integer'])
  assert.deepEqual(found('two missing fields'), ['incompatible MISSING_PROPERTY a b not c'])
})

test('a wrong field that is certain wins over one that is only possible', () => {
  const certain = ['incompatible TYPE_MISMATCH string not integer']
  assert.deepEqual(found('wrong required field and wrong optional field'), certain)
  assert.deepEqual(found('wrong optional field and wrong required field'), certain)
  assert.deepEqual(found('wrong for certain in one alternative, perhaps in the other'),
    ['incompatible EXTRA_PROPERTY a not x', ...certain])
  assert.deepEqual(found('optional field of another type'), ['runtime TYPE_MISMATCH string not integer'])
})

test('a pair of schemas has one result, and a pair inside itself is left to the run', () => {
  const unknown = ['runtime CHECK_SCHEMA']
  // References that lead nowhere.
  for (const name of ['reference to itself', 'same reference to itself', 'references that return to each other'])
    assert.deepEqual(found(name), unknown, name)
  // Shared schemas are compared however often they are used.
  assert.deepEqual(found('schema shared over 16 levels'), [])
  assert.deepEqual(found('wrong field after a schema shared over 16 levels'), ['incompatible TYPE_MISMATCH string not integer'])
  assert.deepEqual(found('path through alternatives shared over 16 levels'), [])
  // Types that contain themselves keep their own findings.
  assert.deepEqual(found('list of itself'), ['runtime CHECK_ITEMS'])
  assert.deepEqual(found('two types that contain themselves'), unknown)
  const both = [...unknown, 'incompatible TYPE_MISMATCH string not integer']
  for (const name of ['wrong field in a type that contains itself', 'wrong field beside a type that contains itself',
    'types that contain each other', 'types that contain each other, the other first', 'types that contain each other in two fields'])
    assert.deepEqual(found(name), both, name)
  assert.deepEqual(found('the other of two types that contain each other'), unknown)
  assert.deepEqual(found('path through alternatives that return to themselves'), ['runtime CHECK_PATH'])
  const members = Object.fromEntries(exact.sets.map(({ name, members }) => [name, members]))
  assert.equal(members['alternative that returns to itself'], null)
  assert.deepEqual(members['alternatives shared over 16 levels'], ['refund', 'question'])
})

test('only the same schema proves itself, and a keyword beside a reference is unknown', () => {
  for (const name of ['same reference', 'same reference with annotations', 'two references to one schema'])
    assert.equal(binding[name].status, 'proven', name)
  for (const name of ['same reference with a keyword in the target', 'same reference with a keyword in the source',
    'reference with other keywords', 'limit beside a reference in the source', 'limit beside a reference in the target',
    'limit without a type in the source', 'limit without a type in the target', 'limit without a type, written in place'])
    assert.deepEqual(found(name), ['runtime CHECK_SCHEMA'], name)
  assert.deepEqual(found('same reference outside the lock'), ['incompatible UNLOCKED_SCHEMA not https://schemas.example.org/other/1'])
})

test('combine reads the items of a list behind a reference', () => {
  const combine = Object.fromEntries(exact.combines.map(vector => [vector.name, vector]))
  assert.equal(combine['items behind a reference'].status, 'proven')
  assert.deepEqual(combine['field that no item has'].diagnostics, [{ status: 'incompatible', location: '/binding/from',
    code: 'MISSING_PATH', expected: ['/item/name'], found: ['id'] }])
  for (const name of ['items behind alternatives', 'items by position', 'list without items'])
    assert.deepEqual(combine[name].diagnostics.map(d => d.code), ['CHECK_PATH'], name)
})

test('frozen versions still compile and only list the same problem', () => {
  const doc = readWorkflow(advanced)
  doc.steps.route.decide = literal('true')
  const text = JSON.stringify(doc)
  const { bundle, diagnostics } = compile(text, planExample())
  assert.equal(compilePlan(text, planExample()).revision, bundle.revision)
  assert.deepEqual(diagnostics.filter(d => d.status === 'incompatible'),
    [{ status: 'incompatible', location: '/steps/route/decide/value', code: 'TYPE_MISMATCH', expected: ['boolean'], found: ['string'] }])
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
