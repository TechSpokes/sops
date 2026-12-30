import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { advancedReplay, lockedSchemas } from '../tools/advanced.mjs'
import { bindingTree, readBinding } from '../tools/bindings.mjs'
import { calling, lock, resource } from '../tools/checking-example.mjs'
import { usableSchemas } from '../tools/locked-schemas.mjs'
import { catalogDigest, compile, compilePlan, digest } from '../tools/plan.mjs'
import { settlement } from '../tools/reconcile.mjs'
import { largestValue, size, small } from '../tools/size.mjs'
import { vectors, written } from '../tools/size-example.mjs'
import { planGraph } from '../tools/step-shape.mjs'
import { stepTypes } from '../tools/step-types.mjs'
import { multiple, readable, readValue } from '../tools/value.mjs'
import { readWorkflow } from '../tools/workflow.mjs'

const read = name => JSON.parse(readFileSync(new URL('../conformance/' + name, import.meta.url)))
const committed = read('sizes.json')
const { catalog } = read('checking.json')
const sources = new Map([[JSON.parse(resource).$id, Buffer.from(resource)]])
const from = pointer => ({ from: pointer })
const literal = value => ({ value })
const sha = bytes => 'sha256-' + createHash('sha256').update(bytes).digest('hex')
// The bytes of the text that a digest is taken of, without the tool.
const written16 = value => Buffer.byteLength(JSON.stringify(value))
const bound = 16777216
const run = name => committed.runs.find(vector => vector.name === name)
const bundleOf = ({ document, catalog: operations = catalog }) =>
  compilePlan(JSON.stringify(document), { catalog: operations, catalogIntegrity: catalogDigest(operations), lock, sources })
// The payloads of a record as bytes and as values.
const bytesOf = ({ payloads }) => new Map(Object.entries(payloads).map(([key, payload]) => [key, Buffer.from(written(payload))]))
const valuesOf = vector => new Map([...bytesOf(vector)].map(([key, bytes]) => [key, JSON.parse(bytes)]))
// The result of a record and the trace of its edges, from one replay.
const replay = vector => {
  const { events, ...admission } = vector.history
  const edges = []
  const result = advancedReplay(bundleOf(vector), sources)(vector.history, admission, bytesOf(vector), { onEdge: ({ reads, ...entry }) =>
    edges.push({ ...entry, reads: reads.map(({ pointer, digest }) => ({ pointer, digest })) }) })
  return { result, edges }
}

test('the committed vectors match the generator', () => {
  assert.deepEqual(vectors(), committed)
  assert.equal(committed.bound, bound)
  assert.equal(largestValue, bound)
})

test('the size of a value is the number of bytes of its canonical form', () => {
  for (const { text, canonical, bytes } of committed.measures) {
    const value = JSON.parse(text)
    assert.equal(size(value), bytes, text)
    assert.equal(Buffer.byteLength(canonical), bytes, text)
    // The canonical form is the text that the digest is taken of.
    assert.deepEqual([digest(value), sha(canonical)], [committed.measures.find(measure => measure.text === text).digest, digest(value)], text)
  }
  const sizes = Object.fromEntries(committed.measures.map(({ text, bytes }) => [text, bytes]))
  assert.deepEqual([sizes.null, sizes.true, sizes.false, sizes['[]'], sizes['{}'], sizes['""']], [4, 4, 5, 2, 2, 2])
  // A number has the size of what the digest writes, not of what arrived.
  assert.deepEqual([sizes['1.0'], sizes['-0'], sizes['1E3'], sizes['1e21'], sizes['12.5'], sizes['0.1'], sizes['1e-7']], [1, 1, 4, 5, 4, 3, 4])
  // A string: two bytes for a quote, a backslash and the short escapes,
  // six for another control character and for half of a pair, otherwise
  // the bytes of UTF-8.
  assert.deepEqual([sizes['"\\u0041"'], sizes['"é"'], sizes['"\\u00e9"'], sizes['"\\ud83d\\ude00"'], sizes['"\\ud83d"'], sizes['"\\ude00\\ud83d"']],
    [3, 4, 4, 6, 8, 14])
  assert.deepEqual([sizes['"\\"\\\\\\/"'], sizes['"\\b\\t\\n\\f\\r"'], sizes['"\\u0000\\u001f"'], sizes['"\\u007f\\u2028"']], [7, 12, 14, 6])
  // A list and an object: the brackets, the commas, each key with its
  // colon. Spaces and the order of keys do not count.
  assert.deepEqual([sizes['[ 1 , 2 ]'], sizes['{"b": [1, "é"], "a": {}}']], [5, 21])
  assert.equal(size({ a: [1, 'é'] }), 14)
  assert.equal(size({ b: 1, a: 2 }), size({ a: 2, b: 1 }))

  // Any value: the size is the sum over its parts.
  let seed = 5
  const random = below => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % below
  const letters = ['a', 'é', '"', '\\', '\n', '\u0001', '\ud800', '\udc00', '\u{1F600}', '/', ' ', '\u007f']
  const text = () => Array.from({ length: random(6) }, () => letters[random(letters.length)]).join('')
  const make = depth => {
    const kind = random(depth > 3 ? 5 : 7)
    return kind === 0 ? null : kind === 1 ? random(2) === 0 : kind === 2 ? (random(1000) - 500) / (random(3) ? 1 : 7) : kind === 3 ? text() :
      kind === 4 ? random(1e9) * 1e15 : kind === 5 ? Array.from({ length: random(4) }, () => make(depth + 1)) :
        Object.fromEntries(Array.from({ length: random(4) }, () => [text(), make(depth + 1)]))
  }
  for (let count = 0; count < 5000; count++) {
    const value = make(0)
    assert.equal(size(value), written16(value))
  }
  // Counted without recursion and without a copy, and only as far as asked.
  assert.equal(size(JSON.parse('['.repeat(1000000) + ']'.repeat(1000000))), 2000000)
  const long = Array.from({ length: 100 }, () => 'a'.repeat(1000000))
  assert.ok(size(long, 3000000) > 3000000 && size(long, 3000000) < 5000000)
  assert.deepEqual([small('a'.repeat(bound - 2)), small('a'.repeat(bound - 1))], [true, false])
})

test('a payload of a vector is its text, or the text around one run of the letter a', () => {
  assert.equal(written('{"a":1}'), '{"a":1}')
  assert.equal(written({ before: '["', fill: 3, after: '"]' }), '["aaa"]')
  let described = 0
  for (const vector of committed.runs) for (const [key, bytes] of bytesOf(vector)) {
    // The digest of the text that a description stands for is its key.
    assert.equal(sha(bytes), key, vector.name)
    if (typeof vector.payloads[key] !== 'string') described++
  }
  assert.ok(described >= committed.runs.length)
  // The file stays small, although its runs hold values at the bound.
  assert.ok(readFileSync(new URL('../conformance/sizes.json', import.meta.url)).length < 400000)
})

test('no value of a run of a 1.2.0 plan has more than 16,777,216 bytes, wherever it comes from', () => {
  const results = {}
  for (const vector of committed.runs) {
    const { name, expected, error } = vector
    if (error) assert.throws(() => replay(vector), { message: error }, name)
    else assert.deepEqual(replay(vector), { result: expected, edges: vector.trace }, name)
    results[name] = error ?? (expected.value?.code ?? expected.status)
  }
  assert.deepEqual(results, {
    'input of a call at the bound': 'returned', 'input of a call one byte over the bound': 'VALUE_SIZE',
    'five steps that each hold the value before them twice': 'VALUE_SIZE',
    'four lists in each other that would have two gigabytes': 'VALUE_SIZE',
    'value that is too large and nested too deep': 'VALUE_SIZE',
    'join whose result is one byte over the bound': 'VALUE_SIZE', 'join whose result is too large, with a fault edge': 'VALUE_SIZE',
    'failed loop whose progress is one byte over the bound': 'VALUE_SIZE',
    'input one byte over the bound': 'INVALID_PAYLOAD', 'output one byte over the bound, recorded as a success': 'INVALID_PAYLOAD',
    'declared error one byte over the bound, recorded as declared': 'INVALID_PAYLOAD',
    'status report one byte over the bound, recorded as evidence': 'INVALID_EVIDENCE',
    'reply one byte over the bound': 'INVALID_PAYLOAD', 'decision one byte over the bound': 'WRONG_SIGNAL' })

  // The value in question has exactly the bound, or one byte more. Each is
  // measured here from the payloads, as the text that a digest is taken of.
  const answered = vector => vector.history.events.filter(event => event.kind === 'succeeded' || event.kind === 'failed')
    .map(event => valuesOf(vector).get(event.payload))
  const largest = vector => Math.max(...[...valuesOf(vector).values()].map(written16))
  const held = {
    'input of a call at the bound': [bound, vector => written16([valuesOf(vector).get(vector.history.input)])],
    'input of a call one byte over the bound': [bound + 1, vector => written16([valuesOf(vector).get(vector.history.input)])],
    'join whose result is one byte over the bound': [bound + 1, vector => written16(answered(vector).slice(0, 2))],
    'failed loop whose progress is one byte over the bound': [bound + 1,
      vector => written16({ state: answered(vector)[0], iterations: 1, error: answered(vector)[1] })],
    'input one byte over the bound': [bound + 1, largest], 'output one byte over the bound, recorded as a success': [bound + 1, largest],
    'declared error one byte over the bound, recorded as declared': [bound + 1, largest],
    'status report one byte over the bound, recorded as evidence': [bound + 1, largest],
    'reply one byte over the bound': [bound + 1, vector => written16(valuesOf(vector).get(vector.history.events.at(-1).payload).value)],
    'decision one byte over the bound': [bound + 1, largest]
  }
  for (const [name, [bytes, measure]] of Object.entries(held)) assert.equal(measure(run(name)), bytes, name)

  // What a host asks before it records an answer or a report.
  const [first] = committed.runs
  const schemas = usableSchemas(bundleOf(first).plan, sources)
  const any = 'https://schemas.example.org/checking/any/1'
  assert.deepEqual([bound - 2, bound - 1].map(length => schemas.validate(any, 'a'.repeat(length))), [true, false])
  const reported = name => {
    const vector = run(name)
    const { plan } = bundleOf(vector)
    const event = vector.history.events.find(event => event.evidence)
    const stored = valuesOf(vector).get(event.evidence)
    return () => settlement({ ...plan.nodes.find(node => node.id === 'go'), businessKey: stored.key }, stored,
      ({ $ref }, value) => usableSchemas(plan, sources).validate($ref, value))
  }
  assert.throws(reported('status report one byte over the bound, recorded as evidence'), { message: 'INVALID_REPORT' })
})

test('a value that a binding would build beyond the bound is a wrong field, and the fault names its first key', () => {
  const fault = (name, step, findings, code = 'VALUE_SIZE') => assert.deepEqual(run(name).expected,
    { status: 'terminated', value: { fault: 'evaluation', step, code, findings }, ready: [] }, name)
  const large = location => ({ location, code: 'VALUE_SIZE' })
  fault('input of a call one byte over the bound', 'go', [large('/steps/go/input/array')])
  // Each step doubles the value. The run ends at the step that would pass
  // the bound.
  fault('five steps that each hold the value before them twice', 'd5', [large('/steps/d5/aggregate/seed/object')])
  const doubled = (vector, steps) => {
    let bytes = written16(valuesOf(vector).get(vector.history.input))
    for (let step = 0; step < steps; step++) bytes = written16({ a: 0, b: 0 }) - 2 + 2 * bytes
    return bytes
  }
  const chain = run('five steps that each hold the value before them twice')
  assert.deepEqual([doubled(chain, 4), doubled(chain, 5) > bound], [bound - 11, true])
  // The size is asked before the depth.
  fault('value that is too large and nested too deep', 'end', [large('/steps/end/return/array')])
  // A value that is left at the bound takes no longer than one that fits.
  // In full it would have 64 lists of 64 lists of 64 lists of 64 lists.
  const lists = run('four lists in each other that would have two gigabytes')
  const list = valuesOf(lists).get(lists.history.input).l
  const inside = bytes => 2 + list.length - 1 + list.length * bytes
  assert.equal(inside(inside(inside(inside(written16(list))))), 2181570689)
  fault('four lists in each other that would have two gigabytes', 'end', [large('/steps/end/return/project')])
  // No read from inside such a value is in the trace either.
  assert.deepEqual(lists.trace, [{ step: 'end', itemPath: [], edge: 'terminated', reads: [] }])
  assert.deepEqual(run('input of a call one byte over the bound').trace, [{ step: 'go', itemPath: [], edge: 'terminated', reads: [] }])
  // A value that fits is read as ever.
  const pointers = name => run(name).trace.map(({ step, edge, reads }) => [step, edge, ...reads.map(read => read.pointer)])
  assert.deepEqual(pointers('input of a call at the bound'), [['go', 'success', '/input'], ['end', 'returned']])

  // The reader against a plain model of the rule: read everything, add up
  // each value of its own, and where the sum is larger than the bound keep
  // only the one finding.
  function model(binding, context, limit) {
    function lookup(pointer, scope, at, out) {
      let current = scope
      for (const token of pointer.split('/').slice(1)) {
        if (current === undefined) return
        if (current === null || typeof current !== 'object' || (Array.isArray(current) && !/^(0|[1-9][0-9]*)$/.test(token)) ||
            !Object.hasOwn(current, token)) return void out.findings.push({ location: at, code: 'MISSING_VALUE' })
        current = current[token]
      }
      return current
    }
    // A value of its own: what it gives, or the one finding.
    function alone(node, scope, out) {
      const inner = { findings: [], reads: [] }
      const [value, bytes] = evaluate(node, scope, inner)
      if (bytes > limit) return void out.findings.push({ location: node.at, code: 'VALUE_SIZE' })
      out.findings.push(...inner.findings)
      out.reads.push(...inner.reads)
      return value
    }
    const whole = value => Object.values(value).includes(undefined) ? undefined : value
    const sum = parts => parts.reduce((bytes, [, part]) => bytes + part, 2 + Math.max(0, parts.length - 1))
    // The value, and the bytes that count for the value around it. A list
    // and an object count also when a member has no value.
    function evaluate(node, scope, out) {
      if (node.kind === 'from') {
        const value = lookup(node.value, scope, node.at, out)
        if (scope === context && value !== undefined) out.reads.push([node.value, value])
        return [value, value === undefined ? 0 : written16(value)]
      }
      if (node.kind === 'value') return [node.value, written16(node.value)]
      if (node.kind === 'array') {
        const parts = node.entries.map(entry => evaluate(entry, scope, out))
        return [whole(parts.map(([value]) => value)), sum(parts)]
      }
      if (node.kind === 'object') {
        const parts = node.fields.map(([, field]) => evaluate(field, scope, out))
        return [whole(Object.fromEntries(node.fields.map(([name], index) => [name, parts[index][0]]))),
          sum(parts) + node.fields.reduce((bytes, [name]) => bytes + written16(name) + 1, 0)]
      }
      if (node.kind === 'choose') {
        const condition = alone(node.when, scope, out)
        if (condition === undefined) return [undefined, 0]
        if (typeof condition === 'boolean') return evaluate(condition ? node.yes : node.no, scope, out)
        out.findings.push({ location: node.when.at, code: 'EXPECTED_BOOLEAN' })
        return [undefined, 0]
      }
      const source = alone(node.source, scope, out)
      const list = Array.isArray(source)
      if (source !== undefined && !list) out.findings.push({ location: node.source.at, code: 'EXPECTED_ARRAY' })
      const capture = Object.fromEntries(node.fields.map(([name, field]) => [name, alone(field, scope, out)]))
      if (!list) return [undefined, 0]
      const parts = source.map((item, index) => evaluate(node.body, { item, index, capture }, out))
      return [whole(parts.map(([value]) => value)), sum(parts)]
    }
    const out = { findings: [], reads: [] }
    const value = alone(bindingTree(binding, '/b'), context, out)
    return [value, [...new Set(out.findings.map(({ location, code }) => location + ' ' + code))].sort(), out.reads]
  }
  let seed = 11
  const random = below => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % below
  const context = { input: { s: 'héllo', n: 12, list: [1, [2, 'x'], { k: null }, 'a"\n'], flag: true, off: false, o: { a: 'q"', b: [] },
    big: 'a'.repeat(50), lists: [[1], [], [[2]]] } }
  const outer = ['/input/s', '/input/n', '/input/list', '/input/list/1', '/input/flag', '/input/off', '/input/o', '/input/big', '/input',
    '/input/absent', '/input/lists']
  const inner = ['/item', '/index', '/capture/c', '/capture/d', '/item/0', '/capture/c/a', '/capture/l']
  function make(depth, inside) {
    const kind = random(depth > 3 ? 2 : 7)
    const read = () => from(inside ? inner[random(inner.length)] : outer[random(outer.length)])
    const next = () => make(depth + 1, inside)
    if (kind === 0) return read()
    if (kind === 1) return literal([null, 1.5, 'é', { z: [] }, true][random(5)])
    if (kind === 2) return { array: Array.from({ length: random(4) }, next) }
    if (kind === 3) return { object: Object.fromEntries(Array.from({ length: random(4) }, (_, i) => [['a', 'é', 'k"', '10'][i], next()])) }
    if (kind === 4) return { choose: { when: !random(3) ? next() : !inside ? from(['/input/flag', '/input/off', '/input/n'][random(3)]) :
      random(2) ? literal(random(2) === 0) : from('/capture/f'), then: next(), else: next() } }
    // A project, also inside a body, where it reads the scope of that body.
    const lists = inside ? ['/item', '/capture/l', '/capture/c'] : ['/input/list', '/input/lists']
    const kept = name => from(inside ? '/capture/' + name : { d: '/input/big', l: '/input/lists', f: '/input/flag' }[name])
    return { project: { source: random(4) ? from(lists[random(lists.length)]) : next(),
      capture: { c: next(), d: kept('d'), l: kept('l'), f: kept('f') }, body: make(depth + 1, true) } }
  }
  let refused = 0, hidden = 0
  for (let count = 0; count < 4000; count++) {
    const binding = make(0, false)
    for (const limit of [0, 4, 5, 12, 40, 100, 400]) {
      const wrong = [], reads = []
      const value = readBinding(binding, context, '/b', (pointer, value) => reads.push([pointer, value]), wrong, limit)
      const [result, wanted, expected] = model(binding, context, limit)
      assert.deepEqual([value, wrong.map(({ location, code }) => location + ' ' + code).sort(), reads], [result, wanted, expected],
        JSON.stringify([limit, binding]))
      if (wanted.some(finding => finding.endsWith(' VALUE_SIZE'))) refused++
      // What the same binding reports with a bound that it does not reach.
      const all = model(binding, context, Infinity)[1]
      if (all.some(finding => !wanted.includes(finding))) hidden++
    }
    // Without a bound the reader is the one of the earlier versions.
    const before = [], after = [], first = [], second = []
    assert.deepEqual([readBinding(binding, context, '/b', (pointer, value) => first.push([pointer, value]), before), before, first],
      [readBinding(binding, context, '/b', (pointer, value) => second.push([pointer, value]), after, 1e9), after, second])
  }
  assert.ok(refused > 5000 && hidden > 1000)

  // A value is left once its bound is passed, so a list that would have
  // 200 gigabytes is refused at once, and so is a source of that size.
  const scope = { input: { big: 'a'.repeat(2000000), list: Array.from({ length: 100000 }, (_, index) => index) } }
  const each = body => ({ project: { source: from('/input/list'), capture: { big: from('/input/big') }, body } })
  for (const [binding, findings, read] of [[each(from('/capture/big')), [{ location: '/b/project', code: 'VALUE_SIZE' }], []],
    [{ array: [from('/input/list'), { project: { source: each({ array: [from('/capture/big'), from('/index')] }), body: from('/index') } }] },
      [{ location: '/b/array/1/project/source/project', code: 'VALUE_SIZE' }], ['/input/list']]]) {
    const wrong = [], reads = []
    assert.equal(readBinding(binding, scope, '/b', pointer => reads.push(pointer), wrong, bound), undefined)
    assert.deepEqual([wrong, reads], [findings, read])
  }
  // Without a list for the wrong fields the reader stops there.
  assert.throws(() => readBinding({ array: [literal('abc')] }, {}, '/b', undefined, undefined, 6), { code: 'VALUE_SIZE', location: '/b/array' })
  assert.deepEqual(readBinding({ array: [literal('abc')] }, {}, '/b', undefined, undefined, 7), ['abc'])
})

test('a result that a step puts together beyond the bound is a fault of the step', () => {
  // Without a fault edge the run ends. No binding is at fault, so the
  // fault has no findings.
  for (const name of ['join whose result is one byte over the bound', 'failed loop whose progress is one byte over the bound'])
    assert.deepEqual(run(name).expected, { status: 'terminated', value: { fault: 'evaluation', step: 'go', code: 'VALUE_SIZE' }, ready: [] }, name)
  // The answers of the step stay in the record.
  const over = run('join whose result is one byte over the bound')
  assert.deepEqual(over.history.events.filter(event => event.kind !== 'transition').map(event => event.kind),
    ['claimed', 'claimed', 'succeeded', 'succeeded'])
  // A failed loop with a declared error has no error edge to take then.
  const failed = run('failed loop whose progress is one byte over the bound')
  assert.deepEqual(failed.history.events.filter(event => event.kind === 'failed').map(event => event.classification), ['declared'])
  assert.equal(failed.document.steps.go.error, 'end')
  // With the edge the step takes it. The outcome has no value.
  const vector = run('join whose result is too large, with a fault edge')
  assert.deepEqual(vector.expected, { status: 'returned', value: { edge: 'fault', classification: 'permanent', code: 'VALUE_SIZE' }, ready: [] })
  const edges = []
  const { events, ...admission } = vector.history
  advancedReplay(bundleOf(vector), sources)(vector.history, admission, bytesOf(vector), { onEdge: (entry, { outcome }) => edges.push([entry.step, entry.edge, outcome]) })
  assert.deepEqual(edges.findLast(([step]) => step === 'go').slice(1), ['fault', { outcome: { edge: 'fault', classification: 'permanent', code: 'VALUE_SIZE' } }])
  assert.deepEqual(vector.trace.map(({ step, edge }) => [step, edge]).slice(-2), [['go', 'fault'], ['told', 'returned']])

  // The scope of a reader knows the form without a value.
  const { plan } = bundleOf(run('join whose result is too large, with a fault edge'))
  const { anyOf: forms } = stepTypes(plan, planGraph(plan)).get('told').properties.steps.properties.go.properties.outcome
  assert.deepEqual(forms.map(form => [Object.keys(form.properties).sort(), form.properties.code]), [
    [['classification', 'code', 'edge', 'value'], { type: 'string' }],
    [['classification', 'code', 'edge'], { type: 'string', const: 'VALUE_SIZE' }]])
  const [, large] = forms
  assert.deepEqual([large.properties.classification, large.required.toSorted(), large.additionalProperties],
    [{ type: 'string', const: 'permanent' }, ['classification', 'code', 'edge'], false])
  // A single call puts nothing together, so its fault has one form.
  const single = bundleOf({ document: calling({ go: { call: 'free', input: literal(1), success: 'end', fault: 'told' },
    told: { return: from('/steps/go/outcome/code') }, end: { return: literal(1) } }) }).plan
  assert.equal(stepTypes(single, planGraph(single)).get('told').properties.steps.properties.go.properties.outcome.anyOf, undefined)

  // A handler that reads the progress after such a fault finds none, and
  // the compiler says beforehand that the read can fail.
  const reading = { ...vector.document, steps: { ...vector.document.steps, told: { return: from('/steps/go/outcome/value') } } }
  const { diagnostics } = compile(JSON.stringify(reading), { catalog, catalogIntegrity: catalogDigest(catalog), lock, sources })
  assert.deepEqual(diagnostics.filter(({ location }) => location.startsWith('/steps/told')),
    [{ status: 'runtime', location: '/steps/told/return/from', code: 'OPTIONAL_PATH' }])
})

test('plans of 1.0.0 and 1.1.0 keep every result, also with a value beyond the bound', () => {
  const dialect = 'https://json-schema.org/draft/2020-12/schema'
  const id = 'https://schemas.example.org/sized/1'
  const any = { $ref: 'https://schemas.example.org/sized/any/1' }
  const bytes = Buffer.from(JSON.stringify({ $schema: dialect, $id: id, $defs: { any: { $id: any.$ref } } }))
  const given = { lock: { lockVersion: '1.0.0', entry: 'org.example.sized', resources: [{ alias: 'org.example.sized', id, retrieval: id, dialect,
    version: '1.0.0', imports: [], integrity: sha(bytes) }] }, catalog: [], catalogIntegrity: catalogDigest([]), sources: new Map([[id, bytes]]) }
  const doc = version => JSON.stringify({ schemaVersion: version, id: 'https://example.org/workflows/sized/1',
    provides: { contract: 'https://contracts.example.org/sized/1', operation: 'run', interaction: 'requestReply', permissions: [],
      cancellation: 'cooperative', effects: 'none', idempotency: 'natural', input: any, output: any, errors: {} },
    requires: {}, start: 'end', steps: { end: { return: { object: { a: from('/input'), b: from('/input') } } } } })
  function result(version, length) {
    const { bundle } = compile(doc(version), given)
    const input = Buffer.from(JSON.stringify('a'.repeat(length)))
    const admission = { execution: 'e', revision: bundle.revision, input: sha(input), deployment: sha(input) }
    return advancedReplay(bundle, given.sources)({ schemaVersion: '1.0.0', ...admission, events: [] }, admission, new Map([[sha(input), input]]))
  }
  for (const version of ['1.0.0', '1.1.0']) {
    const { status, value } = result(version, bound)
    assert.deepEqual([status, value.a.length, value.b.length], ['returned', bound, bound], version)
  }
  assert.deepEqual(result('1.2.0', bound / 2).value, { fault: 'evaluation', step: 'end', code: 'VALUE_SIZE',
    findings: [{ location: '/steps/end/return/object', code: 'VALUE_SIZE' }] })
  assert.throws(() => result('1.2.0', bound), { message: 'INVALID_PAYLOAD' })
  assert.equal(result('1.2.0', 100).status, 'returned')
})

test('a value of a 1.2.0 run is read as JSON is read everywhere, and the schema alone decides whether it is right', () => {
  const { lock: own, resource: text, catalog: operations, document, runs } = committed.numbers
  const local = new Map([[JSON.parse(text).$id, Buffer.from(text)]])
  const given = { catalog: operations, catalogIntegrity: catalogDigest(operations), lock: own, sources: local }
  const bundle = compilePlan(JSON.stringify(document), given)
  const results = {}
  for (const { name, history, payloads, expected, trace, error } of runs) {
    const { events, ...admission } = history
    const edges = []
    const fold = () => advancedReplay(bundle, local)(history, admission, new Map(Object.entries(payloads).map(([key, payload]) => [key, Buffer.from(payload)])),
      { onEdge: ({ reads, ...entry }) => edges.push({ ...entry, reads: reads.map(({ pointer, digest }) => ({ pointer, digest })) }) })
    if (error) assert.throws(fold, { message: error }, name)
    else assert.deepEqual([fold(), edges], [expected, trace], name)
    results[name] = error ?? expected.status
  }
  assert.deepEqual(results, { 'numbers with and without a fraction': 'returned', 'price of 0.07, a multiple of 0.01': 'returned',
    'price of 0.075, no multiple of 0.01': 'INVALID_PAYLOAD', 'number that no double holds': 'INVALID_PAYLOAD',
    'whole number of more digits than a double holds': 'returned', 'key twice in an answer': 'returned' })
  // A value is read as JSON is read everywhere, and the schema alone
  // decides whether it is right. A whole number of more digits than a
  // double holds is the nearest double, and of a key that is written twice
  // the last one counts.
  const byName = Object.fromEntries(runs.map(run => [run.name, run]))
  const long = byName['whole number of more digits than a double holds']
  assert.ok(Object.values(long.payloads).includes('{"amounts":[9007199254740993],"price":1}'))
  assert.deepEqual(long.trace[0].reads, [{ pointer: '/input', digest: sha('{"amounts":[9007199254740992],"price":1}') }])
  const twice = byName['key twice in an answer']
  assert.ok(Object.values(twice.payloads).includes('{"amounts":[],"price":1,"price":2}'))
  assert.deepEqual(twice.expected.value, { half: 0.5, order: { amounts: [], price: 2 } })
  // Only a text that cannot be read is refused.
  assert.ok(Object.values(byName['number that no double holds'].payloads).includes('{"amounts":[1e400],"price":1}'))

  // 12.5, 0.1, 1.0, -0 and 1e21 arrive in the input and, written in another
  // way, in the answer. A binding puts the input beside the constant 0.5.
  const [passed] = runs
  const arrived = Object.values(passed.payloads)
  assert.ok(arrived.includes('{"amounts":[12.5,0.1,1.0,-0,1e21],"price":19.99}'))
  assert.ok(arrived.includes('{"amounts":[1.25e1,1E-1,1,0.0,1000000000000000000000],"price":7e-2}'))
  assert.deepEqual(document.steps.go.input, { object: { order: from('/input'), half: literal(0.5) } })
  // Every one is the same number in the result, written the ECMAScript way.
  assert.deepEqual(passed.expected.value, { half: 0.5, order: { amounts: [12.5, 0.1, 1, 0, 1e21], price: 0.07 } })
  assert.deepEqual(passed.result, { canonical: '{"half":0.5,"order":{"amounts":[12.5,0.1,1,0,1e+21],"price":0.07}}',
    digest: sha('{"half":0.5,"order":{"amounts":[12.5,0.1,1,0,1e+21],"price":0.07}}'), bytes: 66 })
  assert.deepEqual([digest(passed.expected.value), size(passed.expected.value)], [passed.result.digest, passed.result.bytes])
  // The step read the input as that value: the digest of the read is the
  // one of the canonical text, not of the text that arrived.
  const [{ reads: [read] }] = passed.trace
  assert.deepEqual(read, { pointer: '/input', digest: sha('{"amounts":[12.5,0.1,1,0,1e+21],"price":19.99}') })
  // The effect ID of the call covers its input, so a claim fits only an
  // engine that built the same value.
  assert.equal(passed.history.events[0].kind, 'claimed')

  // A number token of a source: written as in JSON, and a double holds it.
  const tokens = { '12.5': true, '0.1': true, '1.0': true, '-0': true, '1e21': true, '1e23': true, '9007199254740993': true,
    '123456789012345678901': true, '0.10000000000000001': true, '1e-400': true, '1e400': false, '-1e400': false,
    '01': false, '+1': false, '.5': false, '0x10': false, NaN: false, Infinity: false }
  for (const [token, holds] of Object.entries(tokens)) assert.equal(readable(token), holds, token)
  // A text of a value is read as `JSON.parse` reads it, with a negative
  // zero as zero. Only a text that cannot be read is refused.
  const texts = ['[1e21,1e23,1152921504606846976]', '{"a":[9007199254740993]}', '{"a":1,"a":2}', '{"a":1,"\\u0061":3}', '[1e-400,0.10000000000000001]',
    '{"a":{"a":1},"b":[{"a":1},{"a":"1e400"}]}']
  for (const text of texts) assert.deepEqual(readValue(text), JSON.parse(text), text)
  assert.deepEqual([readValue('{"a":[9007199254740993]}').a[0], readValue('{"a":1,"\\u0061":3}').a], [9007199254740992, 3])
  for (const text of ['[1e400]', '{"a":-1e400}', '{"a":', '', '[.5]', '[NaN]']) assert.throws(() => readValue(text), { message: 'INVALID_JSON' }, text)
  assert.ok(Object.is(readValue('[-0]')[0], 0))
  // What an engine writes for a value that it read is read again as the
  // same value.
  for (const text of texts) assert.deepEqual(readValue(JSON.stringify(readValue(text))), readValue(text), text)

  // `multipleOf` decides on the decimal written forms.
  for (const [value, of, holds] of [[0.07, 0.01, true], [19.99, 0.01, true], [0.075, 0.01, false], [4.35, 0.01, true], [0.3, 0.1, true],
    [12.5, 0.5, true], [1e21, 1000, true], [1e21, 3, false], [0, 0.01, true], [-0.03, 0.01, true], [1e-7, 1e-8, true], [7, 2, false]])
    assert.equal(multiple(value, of), holds, value + ' ' + of)
  const order = 'https://schemas.example.org/numbers/order/1'
  const schemas = usableSchemas(bundle.plan, local)
  const priced = price => schemas.validate(order, { amounts: [], price })
  assert.deepEqual([0.07, 19.99, 0.075, Infinity, NaN].map(priced), [true, true, false, false, false])
  // Plans of 1.0.0 and 1.1.0 keep the answer of the library, which divides
  // in binary floating point.
  const earlier = lockedSchemas(own, local)
  assert.deepEqual([0.07, 19.99, 0.5].map(price => earlier.validate(order, { amounts: [], price })), [false, false, true])

  // A constant in a 1.2.0 source is any such number. Earlier versions take
  // whole numbers only.
  const source = JSON.stringify(document)
  const written = token => source.replaceAll('"value":0.5', '"value":' + token)
  const constant = token => readWorkflow(written(token)).steps.go.input.object.half.value
  assert.deepEqual(['0.5', '12.5', '1e21', '1.0', '-0', '9007199254740993'].map(constant), [0.5, 12.5, 1e21, 1, 0, 9007199254740992])
  assert.ok(Object.is(constant('-0'), 0))
  for (const token of ['1e400', '.5', '0x10']) assert.throws(() => constant(token), { code: 'INVALID_NUMBER' }, token)
  assert.throws(() => readWorkflow(source.replace('"start":"go"', '"start":"go","start":"go"')), { code: 'DUPLICATE_KEY' })
  for (const version of ['1.0.0', '1.1.0'])
    assert.throws(() => readWorkflow(source.replace('"schemaVersion":"1.2.0"', '"schemaVersion":"' + version + '"')), { code: 'INVALID_NUMBER' }, version)
  // The plan of the source holds the constant, and a whole number in
  // another form gives the same revision.
  assert.equal(compilePlan(written('5e-1'), given).revision, bundle.revision)
  assert.equal(compilePlan(source, given).plan.nodes.find(node => node.id === 'go').input.object.half.value, 0.5)
})
