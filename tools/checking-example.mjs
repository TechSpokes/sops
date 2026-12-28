// Vectors for the rules in docs/checking.md. Every case is written by hand.
// node tools/checking-example.mjs writes them with the results.
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { combineScope } from './check-bindings.mjs'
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

// Schemas that share others or contain themselves.
const local = name => ({ $ref: '#/$defs/' + name })
// Each name in a row is made from two uses of the next one, 16 times over.
const row = (name, make, last) => Object.fromEntries(Array.from({ length: 17 }, (_, i) =>
  [name + i, i < 16 ? make(local(name + (i + 1))) : last]))
const node = (name, value) => closed({ value, left: local(name), right: local(name) }, ['value'])
const shapes = {
  ...row('share', next => closed({ a: next, b: next }), integer),
  ...row('split', next => closed({ a: next, b: next }), { type: 'number' }),
  ...row('pick', next => ({ anyOf: [next, next] }), closed({ a: text })),
  ...row('kind', next => ({ anyOf: [next, next] }), labels),
  self: local('self'), there: local('back'), back: local('there'),
  ring: list(local('ring')), loop: list(local('loop')),
  tree: node('tree', integer), bush: node('bush', { type: 'number' }), reed: node('reed', text),
  // An odd may hold an even and an even holds an odd. `first` and `second`
  // are the same with a number of another type.
  odd: closed({ n: integer, even: local('even') }, ['n']), even: closed({ odd: local('odd') }),
  first: closed({ n: text, even: local('second') }, ['n']), second: closed({ odd: local('first') }),
  either: { anyOf: [local('either'), closed({ a: text })] }, echo: { anyOf: [{ const: 'a' }, local('echo')] },
  // Keywords that a strict schema library refuses in these places.
  limit: { minimum: 0 }, short: { $ref: '#/$defs/text', minLength: 1 }
}

export const resource = JSON.stringify({ $schema: dialect, $id: id, $defs: {
  text, labels, again: { $ref: '#/$defs/labels' }, item: { $anchor: 'item', ...integer },
  order: { $id: 'https://schemas.example.org/checking/order/1', ...closed({ id: { $ref: id + '#/$defs/text' } }) },
  orders: list({ $ref: 'https://schemas.example.org/checking/order/1' }), ...shapes } })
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
  'same reference with a keyword in the target': [order, { $ref: order.$ref, minProperties: 1 }],
  'same reference with a keyword in the source': [{ $ref: order.$ref, minProperties: 1 }, order],
  'same reference with annotations': [{ $ref: order.$ref, title: 'x' }, { $ref: order.$ref, description: 'y', $comment: 'z' }],
  'same reference outside the lock': [{ $ref: 'https://schemas.example.org/other/1' }, { $ref: 'https://schemas.example.org/other/1' }],
  'reference to itself': [ref('/$defs/self'), text],
  'same reference to itself': [ref('/$defs/self'), ref('/$defs/self')],
  'references that return to each other': [ref('/$defs/there'), text],
  'two references to one schema': [ref('/$defs/again'), ref('/$defs/labels')],
  'list of itself': [ref('/$defs/ring'), ref('/$defs/loop')],
  'two types that contain themselves': [ref('/$defs/tree'), ref('/$defs/bush')],
  'wrong field in a type that contains itself': [ref('/$defs/tree'), ref('/$defs/reed')],
  'wrong field beside a type that contains itself': [closed({ n: integer, t: ref('/$defs/tree') }), closed({ n: text, t: ref('/$defs/bush') })],
  'types that contain each other': [ref('/$defs/odd'), ref('/$defs/first')],
  'the other of two types that contain each other': [ref('/$defs/even'), ref('/$defs/second')],
  'types that contain each other, the other first': [closed({ a: ref('/$defs/even'), b: ref('/$defs/odd') }),
    closed({ a: ref('/$defs/second'), b: ref('/$defs/first') })],
  'types that contain each other in two fields': [closed({ a: ref('/$defs/odd'), b: ref('/$defs/even') }),
    closed({ a: ref('/$defs/first'), b: ref('/$defs/second') })],
  'schema shared over 16 levels': [ref('/$defs/share0'), ref('/$defs/split0')],
  'wrong field after a schema shared over 16 levels': [closed({ a: ref('/$defs/share0'), z: integer }), closed({ a: ref('/$defs/split0'), z: text })],
  'path through alternatives that return to themselves': [ref('/$defs/either'), text, from('/a')],
  'path through alternatives shared over 16 levels': [ref('/$defs/pick0'), text, from('/a')],
  'limit without a type in the source': [ref('/$defs/limit'), integer],
  'limit without a type in the target': [integer, ref('/$defs/limit')],
  'limit beside a reference in the source': [ref('/$defs/short'), text],
  'limit beside a reference in the target': [text, ref('/$defs/short')],
  'limit without a type, written in place': [integer, { minimum: 0 }],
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
  'two wrong fields': [closed({ n: integer }), closed({ b: text, a: text }), { object: { b: from('/n'), a: from('/n') } }],
  'three wrong fields with number keys': [closed({ n: integer }), closed({ c: text, 10: text, 2: text }),
    { object: { c: from('/m'), 10: from('/n'), 2: literal(null) } }],
  'missing, extra and wrong fields': [closed({ n: integer }), closed({ c: text, b: text, a: text }),
    { object: { z: from('/n'), y: from('/n'), a: from('/n') } }],
  'two missing fields': [closed({ c: text }), open({ b: text, a: text })],
  'wrong required field and wrong optional field': [closed({ a: integer, z: integer }, ['a']), open({ z: text, a: text }, [])],
  'wrong optional field and wrong required field': [closed({ a: integer, z: integer }, ['z']), open({ z: text, a: text }, [])],
  'wrong for certain in one alternative, perhaps in the other': [
    { anyOf: [closed({ a: integer, x: text }, ['x']), closed({ a: integer })] }, closed({ a: text }, [])],
  'choose with one wrong branch': [closed({ a: integer, b: text }), text, { choose: { when: literal(true), then: from('/b'), else: from('/a') } }],
  'choose on text': [closed({ b: text }), text, { choose: { when: from('/b'), then: from('/b'), else: from('/b') } }],
  'projected items': [list(closed({ a: integer })), list(text), { project: { source: from(''), body: from('/item/a') } }],
  'literal object': [{}, closed({ a: text }), literal({ a: 'x' })],
  'literal object without a field': [{}, closed({ a: text }), literal({})],
  'literal list': [{}, list(text), literal(['x', 'y'])],
  'literal empty list': [{}, list(text), literal([])],
  'list of literals': [{}, list(text), { array: [literal(1)] }]
}
// The items that `combine` reads from the input of an aggregate.
const combines = {
  'items of a list': [list(order), from('/item/id')],
  'items behind a reference': [ref('/$defs/orders'), from('/item/id')],
  'field that no item has': [ref('/$defs/orders'), from('/item/name')],
  'items behind alternatives': [{ anyOf: [ref('/$defs/orders'), list(order)] }, from('/item/name')],
  'items by position': [{ type: 'array', prefixItems: [order], items: order }, from('/item/name')],
  'list without items': [{ type: 'array' }, from('/item/name')]
}
const sets = {
  enum: labels, constant: { const: 'a' }, 'one reference': ref('/$defs/labels'), 'two references': ref('/$defs/again'),
  'alternative that returns to itself': ref('/$defs/echo'), 'alternatives shared over 16 levels': ref('/$defs/kind0'),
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
  'error without an edge': [change('call', s => { delete s.go.error }), 'MISSING_ERROR_EDGE', '/steps/go'],
  'two wrong fields': [change('call', s => { s.go.input.object = { order: from('/input/amount'), amount: from('/input/order') } }),
    'WRONG_FIELDS', input + '/object'],
  'three wrong fields': [change('call', s => {
    s.go.input.object = { order: from('/input/amount'), note: literal('x'), amount: from('/input/total') } }), 'WRONG_FIELDS', input + '/object'],
  'wrong fields in two steps': [change('call', s => {
    s.go.input.object.amount = from('/input/order')
    s.end.return.object.result = literal(1)
  }), 'WRONG_FIELDS', '/steps'],
  'wrong field and missing edge': [change('call', s => {
    delete s.go.error
    s.go.input.object.amount = from('/input/order')
  }), 'WRONG_FIELDS', '/steps/go']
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
    } catch ({ code, pointer: at, findings }) {
      // Every wrong field, without the lines of this document.
      if (code === error && at === pointer)
        return [name, { document: doc, error, pointer, findings: findings.map(({ line, col, ...finding }) => finding) }]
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
    combines: Object.entries(combines).map(([name, [input, combine]]) => {
      const { status, diagnostics } = check(combine, combineScope(check, input, text), text)
      return { name, input, state: text, combine, status, diagnostics }
    }),
    sets: Object.entries(sets).map(([name, schema]) => ({ name, schema, members: check.members(schema) ?? null })) }
}

if (import.meta.main) writeFileSync(new URL('../conformance/checking.json', import.meta.url), JSON.stringify(vectors(), null, 2) + '\n')
