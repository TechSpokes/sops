import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { exampleReports, inspect, render, renderRejection } from '../tools/check.mjs'
import { checker } from '../tools/compatibility.mjs'
import { catalogDigest, compile, compilePlan, digest } from '../tools/plan.mjs'
import { endings, renderEndings } from '../tools/endings.mjs'
import { lint } from '../tools/lint.mjs'
import { planExample } from '../tools/plan-example.mjs'
import { readWorkflow } from '../tools/workflow.mjs'
import { advancedReplay } from '../tools/advanced.mjs'
import { fixture, source as advanced } from '../tools/advanced-example.mjs'
import { nested, vectors as checking } from '../tools/checking-example.mjs'
import { levels } from '../tools/levels.mjs'
import { usableSchemas } from '../tools/locked-schemas.mjs'
import { settlement } from '../tools/reconcile.mjs'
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
const found = name => binding[name].findings.map(d => [d.status, d.code, ...(d.path ? ['at', d.path] : []),
  ...(d.expected ?? []), ...(d.found ? ['not', ...d.found] : [])].join(' '))
const places = name => binding[name].findings.filter(d => d.status === 'incompatible').map(d => d.location.slice('/binding/'.length))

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
    ['wrong field and missing edge', '/steps/go', ['MISSING_ERROR_EDGE', 'TYPE_MISMATCH']],
    ['two wrong fields in a value that is read whole', '/steps/go/input/value', ['TYPE_MISMATCH', 'TYPE_MISMATCH']],
    ['input and seed of an aggregate', '/steps/go', ['TYPE_MISMATCH', 'TYPE_MISMATCH']],
    ['wrong fields in four steps', '/steps', ['TYPE_MISMATCH', 'EXTRA_PROPERTY', 'TYPE_MISMATCH', 'TYPE_MISMATCH', 'INCOMPLETE_ROUTE',
      'TYPE_MISMATCH', 'TYPE_MISMATCH']]])
  // The findings of a document are in one order, whatever order it names
  // its steps and fields in: by location, a place before the places inside
  // it, and then by code.
  assert.deepEqual(rejections['wrong fields in four steps'].findings.map(f => f.location.slice('/steps/'.length)),
    ['b/return/object/result/value', 'first/input/object', 'first/input/object/amount/from', 'first/input/object/order/from',
      'handler/route', 'handler/route/value', 'second/input/object/message/from'])
  assert.deepEqual(Object.keys(rejections['wrong fields in four steps'].document.steps), ['first', 'second', 'done', 'handler', 'a', 'b'])
  // Both bindings of an aggregate are read before the step is refused.
  assert.deepEqual(rejections['input and seed of an aggregate'].findings.map(f => f.location),
    ['/steps/go/aggregate/seed/value', '/steps/go/input/from'])
  // A value that is given whole names each field by its path.
  assert.deepEqual(rejections['two wrong fields in a value that is read whole'].findings.map(f => [f.location, f.path, ...f.expected, ...f.found]),
    [['/steps/go/input/value', '/amount', 'integer', 'string'], ['/steps/go/input/value', '/order', 'string', 'integer']])
  assert.throws(() => build(rejections['two wrong fields in a value that is read whole'].document.steps), error => {
    assert.equal(renderRejection(error), '2 fields are wrong\n' + error.findings.map(f => 'TYPE_MISMATCH ' + f.location + ' at ' +
      error.file + ':' + f.line + ':' + f.col + ', field ' + f.path + ', expected ' + f.expected + ', found ' + f.found + '\n').join(''))
    return true
  })
  assert.ok(Object.values(rejections).every(({ error, findings }) => (findings.length > 1) === (error === 'WRONG_FIELDS')))
  // Keys in canonical order: numbers by value, then the other keys.
  assert.deepEqual(places('two wrong fields'), ['object/a/from', 'object/b/from'])
  assert.deepEqual(places('three wrong fields with number keys'), ['object/2/value', 'object/10/from', 'object/c/from'])
  assert.deepEqual(found('missing, extra and wrong fields'), ['incompatible EXTRA_PROPERTY a b c not y z',
    'incompatible MISSING_PROPERTY b c not a y z', 'incompatible TYPE_MISMATCH string not integer'])
  assert.deepEqual(found('two missing fields'), ['incompatible MISSING_PROPERTY a b not c'])
  // Names are joined within one status only. The field that is extra for
  // certain is named, the one that may be absent is not.
  assert.deepEqual(found('extra field for certain and another perhaps'), ['incompatible EXTRA_PROPERTY a not x'])
  assert.deepEqual(found('missing field for certain in one alternative, perhaps in the other'),
    ['incompatible MISSING_PROPERTY at /o b c not a b', 'runtime OPTIONAL_PROPERTY at /o'])
})

test('a wrong field that is certain wins over one that is only possible', () => {
  const wrong = (status, field) => status + ' TYPE_MISMATCH at /' + field + ' string not integer'
  // Each field is listed with its own status.
  assert.deepEqual(found('wrong required field and wrong optional field'), [wrong('incompatible', 'a'), wrong('runtime', 'z')])
  assert.deepEqual(found('wrong optional field and wrong required field'), [wrong('runtime', 'a'), wrong('incompatible', 'z')])
  // One field that two alternatives hold is listed once, with the stronger status.
  assert.deepEqual(found('wrong for certain in one alternative, perhaps in the other'),
    ['incompatible EXTRA_PROPERTY a not x', wrong('incompatible', 'a')])
  assert.deepEqual(found('optional field of another type'), [wrong('runtime', 'a')])
})

test('a pair of schemas has one result, and a pair inside itself is left to the run', () => {
  const unknown = ['runtime CHECK_SCHEMA']
  // References that lead nowhere.
  for (const name of ['reference to itself', 'same reference to itself', 'references that return to each other'])
    assert.deepEqual(found(name), unknown, name)
  // Shared schemas are compared however often they are used.
  assert.deepEqual(found('schema shared over 16 levels'), [])
  const wrong = field => 'incompatible TYPE_MISMATCH at /' + field + ' string not integer'
  const left = field => 'runtime CHECK_SCHEMA at /' + field
  assert.deepEqual(found('wrong field after a schema shared over 16 levels'), [wrong('z')])
  assert.deepEqual(found('path through alternatives shared over 16 levels'), [])
  // Types that contain themselves keep their own findings.
  assert.deepEqual(found('list of itself'), ['runtime CHECK_ITEMS'])
  assert.deepEqual(found('two types that contain themselves'), [left('left'), left('right')])
  assert.deepEqual(found('wrong field in a type that contains itself'), [left('left'), left('right'), wrong('value')])
  assert.deepEqual(found('wrong field beside a type that contains itself'), [wrong('n'), left('t/left'), left('t/right')])
  assert.deepEqual(found('types that contain each other'), [left('even'), wrong('n')])
  assert.deepEqual(found('types that contain each other, the other first'), [left('a/odd'), left('b/even'), wrong('b/n')])
  assert.deepEqual(found('types that contain each other in two fields'), [left('a/even'), wrong('a/n'), left('b/odd')])
  assert.deepEqual(found('the other of two types that contain each other'), [left('odd')])
  assert.deepEqual(found('path through alternatives that return to themselves'), ['runtime CHECK_PATH'])
  const members = Object.fromEntries(exact.sets.map(({ name, members }) => [name, members]))
  assert.equal(members['alternative that returns to itself'], null)
  assert.deepEqual(members['alternatives shared over 16 levels'], ['refund', 'question'])
})

// A lock of one resource with these definitions, each a payload by its name.
const dialect = 'https://json-schema.org/draft/2020-12/schema'
const named = name => ({ $ref: 'https://schemas.example.org/test/' + name + '/1' })
function lockOf(defs) {
  const id = 'https://schemas.example.org/test/all/1'
  const bytes = Buffer.from(JSON.stringify({ $schema: dialect, $id: id,
    $defs: Object.fromEntries(Object.entries(defs).map(([name, schema]) => [name, { $id: named(name).$ref, ...schema }])) }))
  return { catalog: [], catalogIntegrity: catalogDigest([]), sources: new Map([[id, bytes]]),
    lock: { lockVersion: '1.0.0', entry: 'org.example.test', resources: [{ alias: 'org.example.test', id, retrieval: id, dialect,
      version: '1.0.0', imports: [], integrity: 'sha256-' + createHash('sha256').update(bytes).digest('hex') }] } }
}
// A workflow that returns its input.
const passing = (input, output, schemaVersion = '1.2.0') => JSON.stringify({ schemaVersion, id: 'https://example.org/workflows/test/1',
  provides: { contract: 'https://contracts.example.org/test/1', operation: 'pass', interaction: 'requestReply', permissions: [],
    cancellation: 'cooperative', effects: 'none', idempotency: 'natural', input, output, errors: {} },
  requires: {}, start: 'end', steps: { end: { return: from('/input') } } })
const sides = { lock: exact.lock, sources: new Map([[exact.lock.resources[0].id, Buffer.from(exact.resource)]]) }
const ask = (check, { binding, source, target }) => {
  const { status, findings } = check(binding, source, target)
  return { status, findings }
}

test('each vector has the same result on a fresh checker and after any other question', () => {
  const stored = exact.bindings.map(({ status, findings }) => ({ status, findings }))
  assert.deepEqual(exact.bindings.map(vector => ask(checker(sides), vector)), stored)
  // One checker for all, in the order of the file and against it.
  for (const order of [exact.bindings, exact.bindings.toReversed()]) {
    const one = checker(sides)
    assert.deepEqual(order.map(vector => ask(one, vector)), order.map(({ status, findings }) => ({ status, findings })))
  }
})

test('a circle is the same wherever it is entered, and only its wrong member is rejected', () => {
  const unknown = field => 'runtime CHECK_SCHEMA at /' + field
  const wrong = field => 'incompatible TYPE_MISMATCH at /' + field + ' string not integer'
  // The second pair is inside the first twice. Its wrong field is not a
  // finding of the first, whichever of them is asked.
  assert.deepEqual(found('circle of two whose second pair is reached twice'), [unknown('x'), unknown('y')])
  assert.deepEqual(found('the second pair of a circle of two'), [unknown('back'), wrong('n')])
  assert.deepEqual(found('circle of three, asked at the first'), [unknown('next')])
  assert.deepEqual(found('circle of three, asked at the second'), [wrong('n'), unknown('next')])
  assert.deepEqual(found('circle of three, asked at the third'), [unknown('next')])
  // A pair outside the circle compares the member it holds.
  assert.deepEqual(found('pair outside a circle that leads into it'), [wrong('in/n'), unknown('in/next')])
  assert.deepEqual(['first', 'second', 'third'].map(member => binding['circle of three, asked at the ' + member].status),
    ['runtime', 'incompatible', 'runtime'])
})

test('a wrong field inside a value that is read whole is named with its path', () => {
  const wrong = (field, expected = 'string', found = 'integer') => 'incompatible TYPE_MISMATCH at /' + field + ' ' + expected + ' not ' + found
  assert.deepEqual(found('two wrong fields in a value that is read whole'), [wrong('amount'), wrong('paid', 'null', 'boolean')])
  assert.deepEqual(found('wrong field two levels inside a value'), [wrong('a/b/c')])
  assert.deepEqual(found('missing and extra fields inside a value'),
    ['incompatible EXTRA_PROPERTY at /o a b not z', 'incompatible MISSING_PROPERTY at /o b not a z'])
  assert.deepEqual(binding['wrong fields inside a value and beside it'].findings.map(f => f.location + ' ' + (f.path ?? '')),
    ['/binding/object/x/from ', '/binding/object/y/from /a'])
  // Two fields of one schema are two fields.
  assert.deepEqual(found('two fields of one schema, both wrong'), [wrong('price'), wrong('tax')])
  // One field of a schema that the value holds twice is one field, named at
  // the first place where it is certain.
  assert.deepEqual(found('schema with a wrong field at two places of a value'), [wrong('billing/zip')])
  assert.deepEqual(found('schema with a wrong field at the places 10 and 2'), [wrong('2/zip')])
  assert.deepEqual(found('schema with a wrong field, certain at the second place only'), [wrong('shipping/zip')])
  assert.deepEqual(binding['schema with a wrong field at two places of two bindings'].findings.map(f => f.location + ' ' + f.path),
    ['/binding/object/x/from /zip', '/binding/object/y/from /zip'])
  assert.deepEqual(binding['wrong field below a schema shared over 16 levels'].findings.map(f => f.path),
    ['/' + Array(16).fill('a').join('/'), '/' + Array(15).fill('a').join('/') + '/b'])
  assert.deepEqual(found('reference that cannot be read inside a value'), ['runtime CHECK_SCHEMA at /o/a',
    'incompatible UNLOCKED_SCHEMA at /o/b not https://schemas.example.org/checking/1#/$defs/none'])
})

test('alternatives are one only if they are the same place', () => {
  assert.equal(binding['alternatives that are the same place'].status, 'proven')
  // Equal text at two places is two schemas, in whatever order the keys are.
  for (const name of ['alternatives with equal text at two places', 'alternatives that differ only in the order of their keys'])
    assert.deepEqual(found(name), ['runtime CHECK_SCHEMA'], name)
})

test('the work is bounded by the schemas and not by the ways through them', () => {
  const started = performance.now()
  for (const name of ['path through alternatives that share each other over 24 levels', 'wrong field below a schema shared over 16 levels',
    'schema shared over 16 levels', 'path through alternatives shared over 16 levels'])
    assert.deepEqual(ask(checker(sides), binding[name]).findings, binding[name].findings, name)
  assert.ok(performance.now() - started < 2000)
  assert.deepEqual(found('path through alternatives that share each other over 24 levels'), ['runtime TYPE_MISMATCH string not integer'])
  // A row of 64 steps at one value is read, and a longer one is unknown.
  assert.deepEqual(found('path through 64 steps in a row'), ['incompatible MISSING_PATH /o/a not'])
  assert.deepEqual(found('path through 65 steps in a row'), ['runtime CHECK_PATH'])
  const members = Object.fromEntries(exact.sets.map(({ name, members }) => [name, members]))
  assert.deepEqual([members['64 steps in a row'], members['65 steps in a row']], [['a'], null])
})

test('a schema that cannot be used is refused before the comparison, each time alike', () => {
  const schemas = Object.fromEntries(exact.schemas.map(vector => [vector.name, vector]))
  const refused = Object.values(schemas).filter(vector => vector.error).map(({ name, error, names }) => [name, error, names.length])
  // Every keyword that holds a schema is one step, except `$defs`. Eight of
  // them stay at the value, and ten enter something.
  const staying = ['allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', 'dependentSchemas']
  const entering = ['prefixItems', 'items', 'contains', 'additionalProperties', 'propertyNames', 'unevaluatedItems',
    'unevaluatedProperties', 'contentSchema', 'properties', 'patternProperties']
  assert.deepEqual(refused, [['alternative that returns to itself', 'SCHEMA_CYCLE', 2], ['references that return to each other', 'SCHEMA_CYCLE', 2],
    ['schema that holds all of itself', 'SCHEMA_CYCLE', 2], ['65 steps on the way down', 'SCHEMA_DEPTH', 1],
    ['65 steps in a row at one value', 'SCHEMA_DEPTH', 1], ['circle of 66 schemas', 'SCHEMA_DEPTH', 1],
    ...[...staying, ...entering].map(keyword => ['65 steps, one of them through ' + keyword, 'SCHEMA_DEPTH', 1]),
    ...staying.map(keyword => ['schema that returns to itself through ' + keyword, 'SCHEMA_CYCLE', 2]),
    ['circle of 65 schemas, one step through not', 'SCHEMA_DEPTH', 1], ['circle of 65 schemas, one step through dependentSchemas', 'SCHEMA_DEPTH', 1],
    ['payload in a circle of 66 schemas', 'SCHEMA_DEPTH', 1], ['circle of 62 schemas with a way out of 3 steps', 'SCHEMA_DEPTH', 1]])
  // A schema that is true or false is no step, a definition is not entered,
  // and a circle costs a step for each of its schemas but one.
  for (const name of ['64 steps on the way down', '64 steps in a row at one value', 'circle of 64 schemas',
    'type that contains itself in a field', '64 steps, then schemas that are true or false',
    'definition that no reference names, 65 steps deep and with a word that is no keyword',
    ...[...staying, ...entering].map(keyword => '64 steps, one of them through ' + keyword),
    ...entering.map(keyword => 'schema that contains itself through ' + keyword),
    'payload in a circle of 65 schemas', 'circle of 62 schemas with a way out of 2 steps'])
    assert.deepEqual(schemas[name].findings, [], name)
  assert.equal(exact.schemas.length, 16 + 2 + 36 + 18 + 6)

  // 2,500 objects inside each other, with a last field of another type.
  const chain = (name, last) => Object.fromEntries(Array.from({ length: 2500 }, (_, i) =>
    [name + i, { type: 'object', properties: { next: i < 2499 ? named(name + (i + 1)) : last }, required: ['next'], additionalProperties: false }]))
  const deep = lockOf({ ...chain('s', { type: 'integer' }), ...chain('t', { type: 'string' }) })
  const text = passing(named('s0'), named('t0'))
  const verdicts = [1, 2, 3].map(() => {
    try {
      return compile(text, deep).diagnostics
    } catch ({ code, names }) {
      return [code, names]
    }
  })
  const both = ['https://schemas.example.org/test/s0/1', 'https://schemas.example.org/test/t0/1']
  assert.deepEqual(verdicts, [['SCHEMA_DEPTH', both], ['SCHEMA_DEPTH', both], ['SCHEMA_DEPTH', both]])
  // The frozen versions only list. The comparison ends at any depth and
  // finds the wrong field at the bottom every time.
  for (const version of ['1.0.0', '1.1.0']) for (const round of [1, 2]) {
    const { diagnostics } = compile(passing(named('s0'), named('t0'), version), deep)
    assert.deepEqual(diagnostics, [{ status: 'incompatible', location: '/steps/end/return/from', code: 'TYPE_MISMATCH' }], version + ' ' + round)
  }
})

test('whatever compiles can run, and a word that is no keyword is listed and never refused', () => {
  const schemas = Object.fromEntries(exact.schemas.map(vector => [vector.name, vector]))
  const unknown = [{ status: 'runtime', location: '/steps/end/return/from', code: 'CHECK_SCHEMA' }]
  const fault = { fault: 'evaluation', step: 'end', code: 'INVALID_BINDING_RESULT' }
  // A keyword that the rules do not read is checked by the run.
  assert.deepEqual(schemas['limit without a type'].findings, unknown)
  assert.deepEqual(schemas['limit without a type'].runs.map(run => [run.input, run.status]), [[1, 'returned'], [-1, 'terminated']])
  assert.equal(schemas['limit without a type'].runs[1].value.code, fault.code)
  assert.deepEqual(schemas['limit beside a reference'].findings, unknown)
  assert.deepEqual(schemas['limit beside a reference'].runs.map(run => run.status), ['returned', 'terminated'])
  // What the type check leaves to the run ends it with every wrong field.
  const ends = name => schemas[name].runs.map(({ status, value }) => status === 'returned' ? status :
    value.code + ' ' + value.findings.map(f => f.location.split('/').slice(3).join('/')).join(' '))
  assert.deepEqual(ends('input and seed of an aggregate, both absent'), ['WRONG_FIELDS aggregate/seed/from input/from', 'returned'])
  assert.deepEqual(ends('capture with a wrong field in it, read beside that field'),
    ['MISSING_VALUE return/project/capture/k/object/gone/from', 'MISSING_VALUE return/project/body/object/more/from', 'returned'])
  // JSON Schema passes over a word that is no keyword, so no schema is
  // refused for one. The list names each word at its place, after the
  // findings of the bindings, and the run passes over it too.
  const words = ['https://schemas.example.org/checking/1#/$defs/typo/properties/n/minimun', 'https://schemas.example.org/checking/1#/$defs/typo/titel']
    .map(location => ({ status: 'runtime', location, code: 'UNKNOWN_KEYWORD' }))
  assert.deepEqual(schemas['words that are no keywords'].findings, words)
  assert.deepEqual(schemas['words that are no keywords'].runs, [{ input: { n: -5 }, status: 'returned', value: { n: -5 } }])
  assert.deepEqual(schemas['word that is no keyword, in the source alone'].findings.map(f => f.status + ' ' + f.code),
    ['runtime CHECK_PROPERTY', 'runtime EXTRA_PROPERTY', 'runtime UNKNOWN_KEYWORD', 'runtime UNKNOWN_KEYWORD'])
  // The word is listed wherever its schema sits, on either side.
  const word = { type: 'integer', frobnicate: 1 }
  const places = { root: word, definition: { allOf: [{ $ref: '#/$defs/n' }], $defs: { n: word } },
    property: { type: 'object', properties: { n: word } }, items: { type: 'array', items: word }, alternative: { anyOf: [word] } }
  for (const [place, schema] of Object.entries(places)) for (const side of ['odd', 'plain']) {
    const { diagnostics } = compile(passing(named(side), named(side === 'odd' ? 'plain' : 'odd')), lockOf({ odd: schema, plain: {} }))
    const listed = diagnostics.filter(d => d.code === 'UNKNOWN_KEYWORD')
    assert.deepEqual([listed.length, listed[0].status, listed[0].location.endsWith('/frobnicate'), diagnostics.at(-1)], [1, 'runtime', true, listed[0]], place)
  }
  // A target with such a word is not proven, so the run checks the value.
  // In a source the word restricts nothing, and the proof stands.
  const whole = lockOf({ odd: word, plain: { type: 'integer' } })
  const named1 = { status: 'runtime', location: 'https://schemas.example.org/test/odd/1#/frobnicate', code: 'UNKNOWN_KEYWORD' }
  assert.deepEqual(compile(passing(named('plain'), named('odd')), whole).diagnostics,
    [{ status: 'runtime', location: '/steps/end/return/from', code: 'CHECK_SCHEMA' }, named1])
  assert.deepEqual(compile(passing(named('odd'), named('plain')), whole).diagnostics, [named1])
  // The frozen versions never looked for such a word.
  for (const version of ['1.0.0', '1.1.0']) assert.deepEqual(compile(passing(named('odd'), named('plain'), version), whole).diagnostics, [], version)
  // A definition that no payload uses is not read.
  assert.deepEqual(compile(passing(named('plain'), named('plain')), lockOf({ odd: { $defs: { unused: word } }, plain: {} })).diagnostics, [])
  // A resource that is no schema of the draft is refused with a code too.
  assert.throws(() => compile(passing(named('plain'), named('plain')), lockOf({ odd: { type: 'strng' }, plain: {} })),
    { code: 'INVALID_SCHEMA', names: ['https://schemas.example.org/test/all/1'] })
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
  assert.deepEqual(combine['field that no item has'].findings, [{ status: 'incompatible', location: '/binding/from',
    code: 'MISSING_PATH', expected: ['/item/name'], found: ['id'] }])
  for (const name of ['items behind alternatives', 'items by position', 'list without items'])
    assert.deepEqual(combine[name].findings.map(d => d.code), ['CHECK_PATH'], name)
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

test('a value that a binding builds is compared part by part: each branch of a choose and each entry of a list', () => {
  for (const [name, ...wrong] of [
    ['choose in a field', 'object/a/choose/else/from'],
    ['choose in a field, both branches wrong', 'object/a/choose/else/from', 'object/a/choose/then/from'],
    ['choose two levels down', 'object/o/object/a/choose/else/from'],
    ['choose between literals in a field', 'object/a/choose/else/value'],
    ['choose between whole objects in a field', 'object/o/choose/else/from'],
    ['choose between objects that are built, in a field', 'object/o/choose/else/object', 'object/o/choose/else/object/a/from'],
    ['choose inside a branch of a choose, in a field', 'object/a/choose/then/choose/else/from'],
    ['choose in an entry of a list', 'array/0/choose/else/from'],
    ['choose in a field of an entry of a list', 'array/0/object/a/choose/then/from'],
    ['list of literals', 'array/0/value'],
    ['list with one wrong entry', 'array/1/from']
  ]) assert.deepEqual(places(name), wrong, name)
  assert.deepEqual(found('choose between whole objects in a field'), ['incompatible TYPE_MISMATCH at /a string not integer'])
  // Nothing is compared part by part where the rules do not compare by
  // field or by item, and the list of a `project` may be empty.
  assert.deepEqual(found('choose in a field for a target that is not compared by field'), ['runtime CHECK_SCHEMA'])
  assert.deepEqual(found('list for a target with a limit'), ['runtime CHECK_SCHEMA'])
  assert.deepEqual(found('list for a target without items'), [])
  assert.deepEqual(found('choose in the body of a project'), ['runtime CHECK_ITEMS'])
  for (const [name, pointer] of [['wrong branch of a choose in a field', '/steps/go/input/object/amount/choose/else/from'],
    ['wrong entry of a list', '/steps/go/input/array/1/value']]) {
    const { document: doc, error } = exact.rejections[name]
    assert.throws(() => compilePlan(JSON.stringify(doc), locked), { code: error, pointer })
  }
})

// A small workflow of any version that returns one binding. Its input has
// an integer `n`, and its output a text `a` and a list of text `b`.
const small = (() => {
  const dialect = 'https://json-schema.org/draft/2020-12/schema'
  const id = 'https://schemas.example.org/frozen/1'
  const text = { type: 'string' }
  const payload = name => ({ $ref: 'https://schemas.example.org/frozen/' + name + '/1' })
  const bytes = Buffer.from(JSON.stringify({ $schema: dialect, $id: id, $defs: {
    in: { $id: payload('in').$ref, type: 'object', required: ['n'], properties: { n: { type: 'integer' }, o: {} }, additionalProperties: false },
    out: { $id: payload('out').$ref, type: 'object', required: ['a', 'b'], properties: { a: text, b: { type: 'array', items: text } },
      additionalProperties: false } } }))
  const lock = { lockVersion: '1.0.0', entry: 'org.example.frozen', resources: [{ alias: 'org.example.frozen', id, retrieval: id, dialect,
    version: '1.0.0', imports: [], integrity: 'sha256-' + createHash('sha256').update(bytes).digest('hex') }] }
  const given = { lock, catalog: [], catalogIntegrity: catalogDigest([]), sources: new Map([[id, bytes]]) }
  const doc = (version, binding) => JSON.stringify({ schemaVersion: version, id: 'https://example.org/workflows/frozen/1',
    provides: { contract: 'https://contracts.example.org/frozen/1', operation: 'run', interaction: 'requestReply', permissions: [],
      cancellation: 'cooperative', effects: 'none', idempotency: 'natural', input: payload('in'), output: payload('out'), errors: {} },
    requires: {}, start: 'end', steps: { end: { return: binding } } })
  return { given, doc }
})()

test('frozen versions list a choose in a field and a list as they did', () => {
  const binding = { object: { a: { choose: { when: literal(true), then: literal('x'), else: from('/input/n') } }, b: { array: [from('/input/n')] } } }
  for (const version of ['1.0.0', '1.1.0']) assert.deepEqual(compile(small.doc(version, binding), small.given).diagnostics, [
    { status: 'runtime', location: '/steps/end/return/object/a/choose', code: 'TYPE_MISMATCH' },
    { status: 'runtime', location: '/steps/end/return/object/b/array', code: 'CHECK_SCHEMA' }], version)
  assert.throws(() => compile(small.doc('1.2.0', binding), small.given), { code: 'WRONG_FIELDS', pointer: '/steps/end/return/object' })
})

test('a fault of a run names every problem of the values of its step, whatever their codes', () => {
  const fault = Object.fromEntries(exact.faults.map(vector => [vector.name, vector.value]))
  const listed = name => fault[name].findings.map(found => found.code + ' ' + found.location.slice('/steps/'.length))
  // One problem keeps its own code, several are WRONG_FIELDS, and every
  // fault of the bindings has its list.
  for (const [name, { code, findings }] of Object.entries(fault))
    assert.equal(code, findings.length > 1 ? 'WRONG_FIELDS' : findings[0].code, name)
  for (const code of ['EXPECTED_BOOLEAN', 'EXPECTED_STRING', 'EXPECTED_ARRAY', 'EXPECTED_LIST', 'EXPECTED_LISTS', 'INVALID_STATE',
    'INVALID_CORRELATION', 'INVALID_BUSINESS_KEY', 'INVALID_BINDING_RESULT', 'MISSING_VALUE'])
    assert.ok(Object.values(fault).some(value => value.code === code && value.findings.length === 1), code)
  // A refused value is named at the place of the binding that built it.
  assert.deepEqual(listed('input of a call that its schema refuses'), ['INVALID_BINDING_RESULT go/input/from'])
  assert.deepEqual(listed('input of a call that is built and refused'), ['INVALID_BINDING_RESULT go/input/object'])
  assert.deepEqual(listed('combined state that the state refuses'), ['INVALID_STATE sum/aggregate/combine/from'])
  assert.deepEqual(listed('result of a loop that does not fit as the next input'), ['INVALID_BINDING_RESULT go/loop'])
  // A value has one finding. Its key is not read if its schema refuses it,
  // and it is not checked at all with a wrong field in it.
  assert.deepEqual(listed('key of a refused value'), ['INVALID_BINDING_RESULT go/input/from'])
  assert.deepEqual(listed('two refused items of a map'), ['INVALID_BINDING_RESULT go/input/from'])
  assert.deepEqual(listed('business key of an item that is empty'), ['INVALID_BUSINESS_KEY go/input/from'])
  // Each check of a map goes over the whole list before the next one.
  for (const name of ['map with an empty key in the first item and a refused second item', 'map with a refused first item and an empty key in the second'])
    assert.deepEqual(listed(name), ['INVALID_BINDING_RESULT go/input/from'], name)
  // An absent wait key is a failed read. An absent business key is a wrong
  // key, also where the schema accepts the input without it.
  assert.deepEqual(listed('wait key that is absent'), ['MISSING_VALUE hold/wait/correlation/from'])
  for (const name of ['wait key that is null', 'wait key that is empty', 'wait key that is a number'])
    assert.deepEqual(listed(name), ['INVALID_CORRELATION hold/wait/correlation/from'], name)
  for (const name of ['business key that is absent from an input that its schema accepts', 'business key that is a number in an input that its schema accepts',
    'business key that is empty'])
    assert.deepEqual(listed(name), ['INVALID_BUSINESS_KEY go/input/from'], name)
  // A run with an operation of its own has its catalog. The input schema
  // of that write accepts anything, so only the key can be wrong.
  const absent = exact.faults.find(vector => vector.name === 'business key that is absent from an input that its schema accepts')
  const keep = absent.catalog.find(entry => entry.operation === 'keep')
  assert.deepEqual([absent.input, keep.businessKey, keep.input], [{ v: { n: 1 } }, '/id', { $ref: 'https://schemas.example.org/checking/any/1' }])
  assert.deepEqual(absent.catalog.slice(0, exact.catalog.length), exact.catalog)
  // Every stored fault is what its document gives with its catalog.
  for (const { name, document: doc, catalog: operations = exact.catalog, input, answers, value } of exact.faults) {
    const { bundle } = compile(JSON.stringify(doc), { ...small.given, catalog: operations, catalogIntegrity: catalogDigest(operations),
      lock: exact.lock, sources: new Map([[JSON.parse(exact.resource).$id, Buffer.from(exact.resource)]]) })
    const run = fixture(input, bundle, digest('d'), { sources: new Map([[JSON.parse(exact.resource).$id, Buffer.from(exact.resource)]]), record: true })
    for (const answer of answers) run.settle(run.claim(), answer)
    assert.deepEqual(run.read().value, value, name)
  }
  assert.deepEqual(listed('map with a refused entry and an entry with an absent value'), ['MISSING_VALUE go/input/array/1/object/id/from'])
  // No problem hides behind another, in either position.
  assert.deepEqual(listed('refused value in the first member and absent value in the second'),
    ['INVALID_BINDING_RESULT both/parallel/left/input/from', 'MISSING_VALUE both/parallel/right/input/object/id/from'])
  assert.deepEqual(listed('absent value in the first member and refused value in the second'),
    ['MISSING_VALUE both/parallel/left/input/object/id/from', 'INVALID_BINDING_RESULT both/parallel/right/input/from'])
  assert.deepEqual(listed('input of an aggregate that is no list and seed that the state refuses'),
    ['INVALID_STATE sum/aggregate/seed/from', 'EXPECTED_LIST sum/input/from'])
  assert.deepEqual(listed('input of an aggregate that is no list and seed that is absent'),
    ['MISSING_VALUE sum/aggregate/seed/from', 'EXPECTED_LIST sum/input/from'])
  // The order is that of the locations, never the order in which the
  // members are written or read.
  assert.deepEqual(listed('refused value and empty key in members written against the order'),
    ['INVALID_BUSINESS_KEY both/parallel/a/input/from', 'INVALID_BINDING_RESULT both/parallel/z/input/from'])
  assert.deepEqual(listed('empty key and refused value in members written against the order'),
    ['INVALID_BINDING_RESULT both/parallel/a/input/from', 'INVALID_BUSINESS_KEY both/parallel/z/input/from'])

  // Plans of earlier versions keep the one code they reported, without a list.
  const refused = { object: { a: from('/input/o'), b: { array: [] } } }
  const run = (version, input) => fixture(input, compile(small.doc(version, refused), small.given).bundle, digest('d'),
    { sources: small.given.sources }).read().value
  for (const version of ['1.0.0', '1.1.0'])
    assert.deepEqual(run(version, { n: 1, o: 2 }), { fault: 'evaluation', step: 'end', code: 'INVALID_BINDING_RESULT' }, version)
  assert.deepEqual(run('1.2.0', { n: 1, o: 2 }), { fault: 'evaluation', step: 'end', code: 'INVALID_BINDING_RESULT',
    findings: [{ location: '/steps/end/return/object', code: 'INVALID_BINDING_RESULT' }] })
})

test('a run of a 1.2.0 plan uses no value of more than 128 levels, wherever it enters', () => {
  assert.deepEqual([1, 'a', null, [], {}, [1], { a: [] }, [[1], { a: { b: 2 } }]].map(value => levels(value)), [1, 1, 1, 2, 2, 2, 3, 4])
  assert.deepEqual([127, 128, 129].map(count => levels(nested(count))), [127, 128, 129])
  // Counted without recursion, so any depth has an answer.
  assert.equal(levels(JSON.parse('['.repeat(1000000) + ']'.repeat(1000000))), 1000001)

  const sources = new Map([[JSON.parse(exact.resource).$id, Buffer.from(exact.resource)]])
  const given = { catalog: exact.catalog, catalogIntegrity: catalogDigest(exact.catalog), lock: exact.lock, sources }
  const results = {}
  // The deepest value among the payloads of a record.
  const deepest = {}
  for (const { name, document: doc, catalog: operations = exact.catalog, history, payloads, expected, error } of exact.levels) {
    const bundle = compilePlan(JSON.stringify(doc), { ...given, catalog: operations, catalogIntegrity: catalogDigest(operations) })
    const { events, ...admission } = history
    const replay = () => advancedReplay(bundle, sources)(history, admission, new Map(Object.entries(payloads).map(([key, text]) => [key, Buffer.from(text)])))
    if (error) assert.throws(replay, { message: error }, name)
    else assert.deepEqual(replay(), JSON.parse(expected), name)
    results[name] = error ?? (JSON.parse(expected).value?.code ?? JSON.parse(expected).status)
    deepest[name] = Math.max(...Object.values(payloads).map(text => levels(JSON.parse(text))))
  }
  assert.deepEqual(results, {
    'input of 128 levels': 'returned', 'input of 129 levels': 'INVALID_PAYLOAD',
    'subject of 128 levels': 'pending', 'subject of 129 levels': 'INVALID_BINDING_RESULT',
    'result of 128 levels': 'returned', 'result of 129 levels': 'INVALID_BINDING_RESULT',
    'seed of 128 levels': 'returned', 'seed of 129 levels': 'INVALID_STATE',
    'combined state of 128 levels': 'returned', 'combined state of 129 levels': 'INVALID_STATE',
    'status report of 128 levels': 'returned', 'status report of 129 levels, recorded as evidence': 'INVALID_EVIDENCE',
    'join of two outputs of 127 levels, the list of them read': 'returned', 'join of two outputs of 128 levels': 'VALUE_DEPTH',
    'join of two outputs of 128 levels, with a fault edge': 'returned', 'failed loop with a state of 128 levels': 'returned',
    'output of 128 levels, the value of the outcome read': 'returned', 'output of 128 levels, the outcome read': 'INVALID_BINDING_RESULT',
    'output of 128 levels': 'returned', 'output of 129 levels, recorded as an answer that cannot be used': 'returned',
    'output of 129 levels, recorded as a success': 'INVALID_PAYLOAD',
    'declared error of 128 levels': 'returned', 'declared error of 129 levels, recorded as an answer that cannot be used': 'returned',
    'declared error of 129 levels, recorded as declared': 'INVALID_PAYLOAD',
    'reply of 128 levels': 'returned', 'reply of 129 levels': 'INVALID_PAYLOAD' })
  // Each way in has a record at 128 levels and one at 129.
  for (const way of ['input', 'subject', 'result', 'seed', 'combined state', 'status report', 'output', 'declared error', 'reply'])
    for (const count of [128, 129]) assert.ok(Object.keys(results).some(name => name.startsWith(way + ' of ' + count + ' levels')), way + ' ' + count)
  // A value that a step puts together has the same limit. Two answers of
  // 127 levels make a list of 128, which the next step reads whole. Two of
  // 128 are a fault of the step: the run ends there, or takes `fault`.
  const level = name => exact.levels.find(vector => vector.name === name)
  const result = name => JSON.parse(level(name).expected)
  const edges = name => level(name).history.events.filter(event => event.kind === 'transition').map(({ step, edge }) => step + ' ' + edge)
  assert.deepEqual([deepest['join of two outputs of 127 levels, the list of them read'], deepest['join of two outputs of 128 levels']], [127, 128])
  assert.deepEqual(edges('join of two outputs of 127 levels, the list of them read').slice(0, 2), ['go success', 'use success'])
  assert.deepEqual(result('join of two outputs of 128 levels'), { status: 'terminated', value: { fault: 'evaluation', step: 'go', code: 'VALUE_DEPTH' }, ready: [] })
  assert.deepEqual(edges('join of two outputs of 128 levels, with a fault edge')[0], 'go fault')
  // The progress of a failed loop holds the state one level down, so it
  // takes `fault` although a declared error had decided the edge.
  assert.deepEqual(edges('failed loop with a state of 128 levels').slice(0, 3), ['go repeat', 'go repeat', 'go fault'])
  // The outcome of a step is a record. Read whole it is a value that a
  // binding built, and that binding is named.
  assert.deepEqual(result('output of 128 levels, the outcome read').value, { fault: 'evaluation', step: 'use', code: 'INVALID_BINDING_RESULT',
    findings: [{ location: '/steps/use/input/from', code: 'INVALID_BINDING_RESULT' }] })
  // A reader with a limit of 128 levels can open the file.
  assert.ok(levels(exact) <= 128)
  // A status report is counted as a whole. One of 129 levels is no
  // evidence, also when the output in it has 128.
  const reported = level('status report of 128 levels'), beyond = level('status report of 129 levels, recorded as evidence')
  const settledWith = ({ document: doc, catalog: operations, history, payloads }, kind) => {
    const { plan } = compilePlan(JSON.stringify(doc), { ...given, catalog: operations, catalogIntegrity: catalogDigest(operations) })
    const valid = ({ $ref }, value) => usableSchemas(plan, sources).validate($ref, value)
    const node = plan.nodes.find(node => node.id === 'go')
    const event = history.events.find(event => event.kind === kind)
    const stored = JSON.parse(payloads[event.evidence])
    return { levels: levels(stored), output: levels(stored.output), settle: () => settlement({ ...node, businessKey: stored.key }, stored, valid) }
  }
  const within = settledWith(reported, 'succeeded'), over = settledWith(beyond, 'succeeded')
  assert.deepEqual([within.levels, within.output, over.levels, over.output], [128, 127, 129, 128])
  assert.equal(within.settle().kind, 'succeeded')
  assert.throws(over.settle, { message: 'INVALID_REPORT' })
  // What a host asks before it records an answer.
  const [{ document: doc }] = exact.levels
  const any = { $ref: 'https://schemas.example.org/checking/any/1' }
  const schemas = usableSchemas(compilePlan(JSON.stringify(doc), given).plan, sources)
  assert.deepEqual([128, 129].map(count => schemas.validate(any.$ref, nested(count))), [true, false])

  // Earlier versions keep every result they had. Where the tool cannot go
  // on, it ends with a stable code.
  const reads = { object: { a: from('/input/o'), b: { array: [] } } }
  function run(version, depth) {
    const { bundle } = compile(small.doc(version, reads), small.given)
    const input = Buffer.from('{"n":1,"o":' + '['.repeat(depth) + ']'.repeat(depth) + '}')
    const key = 'sha256-' + createHash('sha256').update(input).digest('hex')
    const admission = { execution: 'e', revision: bundle.revision, input: key, deployment: key }
    return advancedReplay(bundle, small.given.sources)({ schemaVersion: '1.0.0', ...admission, events: [] }, admission, new Map([[key, input]])).value
  }
  for (const version of ['1.0.0', '1.1.0']) {
    assert.deepEqual(run(version, 1000), { fault: 'evaluation', step: 'end', code: 'INVALID_BINDING_RESULT' }, version)
    assert.throws(() => run(version, 100000), { message: 'VALUE_DEPTH' }, version)
  }
  for (const depth of [127, 1000, 100000]) assert.throws(() => run('1.2.0', depth), { message: 'INVALID_PAYLOAD' })
  assert.equal(run('1.2.0', 126).code, 'INVALID_BINDING_RESULT')
})

test('the lock reader refuses first, in the order of its walk', () => {
  const other = 'http://json-schema.org/draft-07/schema#'
  const gone = named('gone')
  const dynamic = { $dynamicAnchor: 'me' }
  const refusal = (defs, version = '1.2.0') => {
    try {
      compile(passing(named('p'), named('p'), version), lockOf(defs))
      return 'compiles'
    } catch ({ message }) {
      return message.split(' at ')[0].replace(/https:\/\/schemas\.example\.org\/test\//g, '')
    }
  }
  const cases = [
    // In one schema the dialect comes before the dynamic keywords.
    ['DIALECT_MISMATCH p/1', { p: { $schema: other, ...dynamic } }],
    // A schema comes before the schemas it holds, and those in a fixed
    // order of their keywords, whatever the order of the text.
    ['UNSUPPORTED_DYNAMIC p/1', { p: { ...dynamic, properties: { a: { $schema: other } } } }],
    ['DIALECT_MISMATCH q/1', { p: { type: 'object' }, q: { items: dynamic, $defs: { d: { $schema: other } } } }],
    ['UNSUPPORTED_DYNAMIC q/1', { p: { type: 'object' }, q: { contentSchema: { $schema: other }, not: dynamic } }],
    ['DIALECT_MISMATCH q/1', { p: { type: 'object' }, q: { allOf: [dynamic], patternProperties: { a: { $schema: other } } } }],
    // A reference is looked up after all schemas were read, also one in a
    // definition that nothing uses.
    ['UNSUPPORTED_DYNAMIC q/1', { p: { properties: { a: gone } }, q: dynamic }],
    ['UNRESOLVED_REFERENCE gone/1', { p: { type: 'integer', $defs: { unused: gone } } }],
    ['UNRESOLVED_REFERENCE all/1#nowhere', { p: { properties: { a: { $ref: 'https://schemas.example.org/test/all/1#nowhere' } } } }]
  ]
  for (const version of ['1.0.0', '1.1.0', '1.2.0'])
    assert.deepEqual(cases.map(([, defs]) => refusal(defs, version)), cases.map(([code]) => code), version)
  // The reader is before the rules of 1.2.0, and a pointer that leads to
  // nothing comes after them and before a schema that cannot be prepared.
  const nowhere = { $ref: 'https://schemas.example.org/test/p/1#/$defs/nowhere' }
  const circle = { anyOf: [named('p')] }
  assert.equal(refusal({ p: { ...circle, properties: { a: gone } } }), 'UNRESOLVED_REFERENCE gone/1')
  assert.equal(refusal({ p: { ...circle, properties: { a: nowhere } } }), 'SCHEMA_CYCLE p/1# p/1#/anyOf/0')
  // A word that is no keyword refuses nothing.
  assert.equal(refusal({ p: { minimun: 1 } }), 'compiles')
  assert.equal(refusal({ p: { properties: { a: nowhere, b: { type: 'string', pattern: '(' } } } }), 'UNRESOLVED_REFERENCE p/1#/$defs/nowhere')
  assert.equal(refusal({ p: { properties: { b: { type: 'string', pattern: '(' } } } }), 'INVALID_SCHEMA p/1')
  assert.equal(refusal({ p: { type: 'integer', $defs: { unused: nowhere } } }), 'compiles')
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

test('the names of unusable schemas do not depend on the order of the keys in a map', async () => {
  const { schemaGraph } = await import('../tools/locked-schemas.mjs')
  const id = 'https://example.org/schemas/order'
  const words = (...names) => {
    const defs = Object.fromEntries(names.map(name => [name, { minimun: 1 }]))
    const properties = Object.fromEntries(names.map(name => [name, { $ref: id + '#/$defs/' + name }]))
    return schemaGraph(new Map([[id, { $id: id, type: 'object', properties, $defs: defs }]])).survey(id).words
  }
  const sorted = ['b', 'a', 'c'].sort().map(name => id + '#/$defs/' + name + '/minimun')
  assert.deepEqual(words('b', 'a', 'c'), sorted)
  assert.deepEqual(words('c', 'b', 'a'), sorted)
  // Names that a parser of ECMAScript would move to the front.
  assert.deepEqual(words('b', '10', '9'), ['10', '9', 'b'].map(name => id + '#/$defs/' + name + '/minimun'))
})
