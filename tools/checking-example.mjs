// Vectors for the rules in docs/checking.md. Every case is written by hand.
// node tools/checking-example.mjs writes them with the results.
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { checker } from './compatibility.mjs'
import { compilePlan } from './plan.mjs'
import { planGraph } from './step-shape.mjs'
import { stepTypes } from './step-types.mjs'
import { deps, document, documents } from './support-example.mjs'

const dialect = 'https://json-schema.org/draft/2020-12/schema'
const id = 'https://schemas.example.org/checking/1'
const text = { type: 'string' }
const integer = { type: 'integer' }
const from = pointer => ({ from: pointer })
const literal = value => ({ value })
const list = items => ({ type: 'array', items })
const open = (properties, required = Object.keys(properties)) => ({ type: 'object', required, properties })
const closed = (...args) => ({ ...open(...args), additionalProperties: false })
const labels = { type: 'string', enum: ['refund', 'question'] }

export const resource = JSON.stringify({ $schema: dialect, $id: id, $defs: {
  text, labels, again: { $ref: '#/$defs/labels' }, item: { $anchor: 'item', ...integer },
  order: { $id: 'https://schemas.example.org/checking/order/1', ...closed({ id: { $ref: id + '#/$defs/text' } }) } } })
export const lock = { lockVersion: '1.0.0', entry: 'org.example.checking', resources: [{ alias: 'org.example.checking', id,
  retrieval: id, dialect, version: '1.0.0', imports: [], integrity: 'sha256-' + createHash('sha256').update(resource).digest('hex') }] }
const ref = fragment => ({ $ref: id + '#' + fragment })
const order = { $ref: 'https://schemas.example.org/checking/order/1' }

// The binding reads the source directly, unless a third entry says otherwise.
const pairs = {
  'same reference': [order, order],
  'reference to a definition': [ref('/$defs/text'), text],
  'reference to a reference': [ref('/$defs/again'), text],
  'reference to an anchor': [ref('item'), text],
  'reference outside the lock': [{ $ref: 'https://schemas.example.org/other/1' }, text],
  'reference with other keywords': [{ $ref: order.$ref, minProperties: 1 }, text],
  'integer to number': [integer, { type: 'number' }],
  'number to integer': [{ type: 'number' }, integer],
  'one of two types': [{ type: ['string', 'null'] }, text],
  'two types to both': [{ type: 'string' }, { type: ['string', 'null'] }],
  'no type to a type': [{}, text],
  'any target': [integer, {}],
  'forbidden target': [integer, false],
  'constant type': [{ const: 1 }, text],
  'enum type': [{ enum: ['a', 1] }, { type: 'boolean' }],
  'unproven constraint': [text, { ...text, minLength: 1 }],
  'limits respected': [{ ...integer, minimum: 0, maximum: 10 }, { ...integer, minimum: -5, maximum: 10 }],
  'limits not respected': [{ ...integer, minimum: 0 }, { ...integer, minimum: 0, maximum: 10 }],
  'list items': [list(integer), list({ type: 'number' })],
  'list items that differ': [list(integer), list(text)],
  'missing in a closed object': [closed({ a: text }), open({ a: text, b: text })],
  'missing in an open object': [open({ a: text }), open({ a: text, b: text })],
  'optional field': [closed({ a: text }, []), open({ a: text })],
  'field of another type': [closed({ a: integer }), open({ a: text })],
  'optional field of another type': [closed({ a: integer }, []), open({ a: text }, [])],
  'extra field': [closed({ a: text, b: text }), closed({ a: text })],
  'optional extra field': [closed({ a: text, b: text }, ['a']), closed({ a: text })],
  'open source to a closed target': [open({ a: text }), closed({ a: text })],
  'every alternative fits': [{ anyOf: [integer, { type: 'number' }] }, { type: 'number' }],
  'some alternatives fit': [{ oneOf: [integer, text] }, text],
  'no alternative fits': [{ anyOf: [integer, { type: 'null' }] }, text],
  'path in a closed object': [closed({ a: text }), text, from('/a')],
  'optional path': [closed({ a: text }, []), text, from('/a')],
  'path that cannot exist': [closed({ a: text }), text, from('/b')],
  'path below a scalar': [closed({ a: text }), text, from('/a/b')],
  'path in an open object': [open({ a: text }), text, from('/b')],
  'path into a list': [list(text), text, from('/0')],
  'path in one alternative': [{ oneOf: [closed({ a: text }), closed({ b: text })] }, text, from('/a')],
  'annotations in the target': [closed({ a: text }), { ...open({ a: text, b: text }), $comment: 'x', title: 'x', default: {}, examples: [{}], $defs: {} }],
  'missing below an optional field': [closed({ o: closed({ a: text }) }, []), open({ o: open({ a: text, b: text }) }, [])],
  'missing with a pattern in the source': [{ ...closed({ a: text }), patternProperties: { '^b$': text } }, open({ a: text, b: text })],
  'extra field allowed by a pattern in the source': [{ ...closed({ a: text }), patternProperties: { '^b$': text } }, closed({ a: text })],
  'path in a closed object or null': [{ ...closed({ a: text }), type: ['object', 'null'] }, text, from('/a')],
  'path that no object or null has': [{ ...closed({ a: text }), type: ['object', 'null'] }, text, from('/b')],
  'path in a closed object or list': [{ ...closed({ a: text }), type: ['object', 'array'] }, text, from('/b')],
  'path in a closed schema without a type': [{ properties: { a: text }, additionalProperties: false }, text, from('/b')],
  'path matched by a pattern': [{ ...closed({ a: text }), patternProperties: { '^b$': text } }, text, from('/b')],
  'object or null as a source': [{ ...closed({ a: text }), type: ['object', 'null'] }, open({ a: text, b: text })],
  'list with a limit in the target': [list(text), { ...list(integer), maxItems: 3 }],
  'literal': [{}, integer, literal(1)],
  'literal of another type': [{}, { type: 'boolean' }, literal('true')],
  'literal within limits': [{}, { ...integer, maximum: 10 }, literal(10)],
  'object with a wrong field': [closed({ a: integer }), closed({ x: text, y: text }), { object: { x: from('/a'), y: literal('y') } }],
  'choose with one wrong branch': [closed({ a: integer, b: text }), text, { choose: { when: literal(true), then: from('/b'), else: from('/a') } }],
  'choose on text': [closed({ b: text }), text, { choose: { when: from('/b'), then: from('/b'), else: from('/b') } }],
  'projected items': [list(closed({ a: integer })), list(text), { project: { source: from(''), body: from('/item/a') } }],
  'literal object': [{}, closed({ a: text }), literal({ a: 'x' })],
  'literal object without a field': [{}, closed({ a: text }), literal({})],
  'literal list': [{}, list(text), literal(['x', 'y'])],
  'literal empty list': [{}, list(text), literal([])],
  'list of literals': [{}, list(text), { array: [literal(1)] }]
}
const sets = {
  enum: labels, constant: { const: 'a' }, 'one reference': ref('/$defs/labels'), 'two references': ref('/$defs/again'),
  'anyOf of constants': { anyOf: [{ const: 'a' }, { const: 'b' }] }, 'oneOf of constants': { oneOf: [{ const: 'a' }, { const: 'b' }] },
  'nested alternatives': { anyOf: [{ oneOf: [{ const: 'a' }, labels] }, { const: 'b' }] },
  text, 'one open alternative': { anyOf: [{ const: 'a' }, text] }, 'enum with a number': { enum: ['a', 1] }, 'number constant': { const: 1 }
}

// The scope of one step in a plan of outcomes.json, for each kind of step
// before it. See docs/outcomes.md.
const scopes = [['call', 'end'], ['loop', 'end'], ['requireAll', 'end'], ['collect', 'end'], ['parallel', 'end'], ['wait', 'end'],
  ['approval', 'end'], ['decide', 'end'], ['aggregate', 'end'], ['route', 'a'], ['sharedHandler', 'handler']]

// One wrong document for each code that rejects a workflow since 1.2.0.
const change = (name, edit) => {
  const steps = structuredClone(documents[name])
  edit(steps)
  return steps
}
const input = '/steps/go/input'
const wrong = {
  'decide on text': [change('decide', s => { s.go.decide = literal('true') }), 'TYPE_MISMATCH', '/steps/go/decide/value'],
  'route on a number': [change('routeInput', s => { s.choose.route = literal(1) }), 'TYPE_MISMATCH', '/steps/choose/route/value'],
  'input of another type': [change('call', s => { s.go.input.object.amount = from('/input/order') }), 'TYPE_MISMATCH', input + '/object/amount/from'],
  'read that cannot exist': [change('callWithoutFault', s => { s.end.return.object.detail = from('/steps/go/outcome/classification') }),
    'MISSING_PATH', '/steps/end/return/object/detail/from'],
  'field left out': [change('call', s => { delete s.go.input.object.amount }), 'MISSING_PROPERTY', input + '/object'],
  'field too many': [change('call', s => { s.go.input.object.note = literal('x') }), 'EXTRA_PROPERTY', input + '/object'],
  'case outside the set': [change('route', s => { s.choose.cases.refunds = 'b' }), 'UNKNOWN_CASE', '/steps/choose/cases/refunds'],
  'case missing': [change('routeCovered', s => { delete s.choose.cases.question }), 'INCOMPLETE_ROUTE', '/steps/choose/route'],
  'error without an edge': [change('call', s => { delete s.go.error }), 'MISSING_ERROR_EDGE', '/steps/go']
}

export function vectors() {
  const sources = new Map([[id, Buffer.from(resource)]])
  const check = checker({ lock, sources })
  const bindings = Object.entries(pairs).map(([name, [source, target, binding = from('')]]) => {
    const { status, diagnostics } = check(binding, source, target)
    return { name, source, target, binding, status, diagnostics }
  })
  const rejections = Object.fromEntries(Object.entries(wrong).map(([name, [steps, error, pointer]]) => {
    const doc = document(steps)
    try {
      compilePlan(JSON.stringify(doc), deps())
    } catch ({ code, pointer: at }) {
      if (code === error && at === pointer) return [name, { document: doc, error, pointer }]
      throw Error(name + ': ' + code + ' ' + at)
    }
    throw Error(name + ' was accepted')
  }))
  const locked = deps()
  return { lock, resource, bindings, rejections,
    scopes: scopes.map(([name, step]) => {
      const { plan } = compilePlan(JSON.stringify(document(documents[name])), locked)
      return { plan: name, step, schema: stepTypes(plan, planGraph(plan)).get(step) }
    }),
    sets: Object.entries(sets).map(([name, schema]) => ({ name, schema, members: check.members(schema) ?? null })) }
}

if (import.meta.main) writeFileSync(new URL('../conformance/checking.json', import.meta.url), JSON.stringify(vectors(), null, 2) + '\n')
