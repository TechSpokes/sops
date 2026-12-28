// Vectors for the rules in docs/checking.md. Every case is written by hand.
// node tools/checking-example.mjs writes them with the results.
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { combineScope } from './check-bindings.mjs'
import { fixture } from './advanced-example.mjs'
import { digest } from './canonical.mjs'
import { checker } from './compatibility.mjs'
import { catalogDigest, compile, compilePlan } from './plan.mjs'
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
const pick = (yes, no, when = '/flag') => ({ choose: { when: from(when), then: yes, else: no } })
const flags = closed({ flag: { type: 'boolean' }, s: text, n: integer, o: closed({ a: text }), w: closed({ a: integer }) })

// Schemas that share others or contain themselves.
const local = name => ({ $ref: '#/$defs/' + name })
// Each name in a row is made from two uses of the next one, 16 times over.
const row = (name, make, last) => Object.fromEntries(Array.from({ length: 17 }, (_, i) =>
  [name + i, i < 16 ? make(local(name + (i + 1))) : last]))
const node = (name, value) => closed({ value, left: local(name), right: local(name) }, ['value'])
// Two rows of alternatives. Each name offers the next of both rows, 24 times
// over, so the ways through them double with every level.
const lattice = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [
  ['fork' + i, i < 24 ? { anyOf: [local('fork' + (i + 1)), local('turn' + (i + 1))] } : closed({ a: text })],
  ['turn' + i, i < 24 ? { anyOf: [local('turn' + (i + 1)), local('fork' + (i + 1))] } : closed({ a: integer })]]).flat())
// Objects that hold the next one, `length` names deep, and then `last`.
const chain = (name, length, last) => Object.fromEntries(Array.from({ length }, (_, i) =>
  [name + i, closed({ next: i < length - 1 ? local(name + (i + 1)) : last })]))
// A circle of `count` objects that hold each other. `more` gives fields
// beside the next object, and `link` the schema that names the next object.
const hoop = (name, count, { more = () => ({}), link = (next, i) => next, back = local(name + 0) } = {}) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) =>
    [name + i, closed({ next: link(i < count - 1 ? local(name + (i + 1)) : back, i), ...more(i) }, [])]))
// Every keyword that holds a schema, a list of schemas or a map of schemas,
// except `$defs`, by what a step through it does: it stays at the value or
// it enters something. `held` puts a schema under a keyword.
const staying = ['allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', 'dependentSchemas']
const entering = ['prefixItems', 'items', 'contains', 'additionalProperties', 'propertyNames', 'unevaluatedItems',
  'unevaluatedProperties', 'contentSchema', 'properties', 'patternProperties']
const held = (keyword, schema) => ({ [keyword]: ['allOf', 'anyOf', 'oneOf', 'prefixItems'].includes(keyword) ? [schema] :
  ['dependentSchemas', 'properties'].includes(keyword) ? { a: schema } : keyword === 'patternProperties' ? { '^a': schema } : schema })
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
  limit: { minimum: 0 }, short: { $ref: '#/$defs/text', minLength: 1 },
  // A circle of two whose second pair is reached twice, a circle of three,
  // and a schema outside that leads into it. The second name of each pair of
  // rows has a field of another type.
  ping: closed({ x: local('pong'), y: local('pong') }), pong: closed({ back: local('ping'), n: integer }),
  tick: closed({ x: local('tock'), y: local('tock') }), tock: closed({ back: local('tick'), n: text }),
  rock: closed({ next: local('paper') }), paper: closed({ next: local('shears'), n: integer }), shears: closed({ next: local('rock') }),
  gold: closed({ next: local('silver') }), silver: closed({ next: local('bronze'), n: text }), bronze: closed({ next: local('gold') }),
  door: closed({ in: local('paper') }), gate: closed({ in: local('silver') }),
  ...lattice,
  // The same shared row with a last schema of another type.
  ...row('spoil', next => closed({ a: next, b: next }), text),
  // A schema with a field of another type, to use at several places.
  stay: closed({ zip: integer }), stop: closed({ zip: text }),
  // Equal text at two places, and the same keywords in another order.
  brief: { type: 'string', maxLength: 5 },
  twice: { anyOf: [closed({ v: local('brief') }), closed({ v: local('brief') })] },
  twins: { anyOf: [closed({ v: { type: 'string', maxLength: 5 } }), closed({ v: { type: 'string', maxLength: 5 } })] },
  mixed: { anyOf: [closed({ v: { maxLength: 5, type: 'string' } }), closed({ v: { type: 'string', maxLength: 5 } })] },
  any: {},
  // Words that are no keywords.
  typo: { type: 'object', properties: { n: { type: 'integer', minimun: 0 } }, titel: 'x' },
  // 64 steps on the way down from the payload that names the first, then
  // 65. A reference is a step, and so is a property.
  ...chain('deep', 32, integer), ...chain('steep', 32, closed({ last: integer })),
  // 64 steps, and then schemas that are `true` or `false`.
  ...chain('flat', 32, { properties: { q: true }, additionalProperties: false, items: true, not: false }),
  // One step through each keyword and then 62 or 63 more. With the two
  // steps that lead here from a payload these are 64 and 65.
  ...Object.fromEntries([...staying, ...entering].flatMap(keyword =>
    [['near-' + keyword, held(keyword, local('deep1'))], ['far-' + keyword, held(keyword, local('steep1'))]])),
  // A schema under each keyword that names the schema it stands in.
  ...Object.fromEntries([...staying, ...entering].map(keyword => ['self-' + keyword, held(keyword, local('self-' + keyword))])),
  // A definition is held and never entered.
  aside: { type: 'integer', $defs: { far: local('steep0'), odd: { minimun: 1 } } },
  // 65 steps in a row at one value from a reference to the first, and 64
  // from a reference to `almost`.
  ...Object.fromEntries(Array.from({ length: 33 }, (_, i) => ['wide' + i, i < 32 ? { anyOf: [local('wide' + (i + 1))] } : { const: 'a' }])),
  almost: local('wide1'),
  // 32 objects that hold each other in a circle of 64 schemas, and 33.
  ...Object.fromEntries(Array.from({ length: 32 }, (_, i) => ['wheel' + i, closed({ next: local('wheel' + (i + 1) % 32) }, [])])),
  ...Object.fromEntries(Array.from({ length: 33 }, (_, i) => ['round' + i, closed({ next: local('round' + (i + 1) % 33) }, [])])),
  // A circle of 65 schemas: 32 objects, and one of them names the next
  // through one more schema.
  ...hoop('never', 32, { link: (next, i) => i === 9 ? { not: next } : next }),
  ...hoop('given', 32, { link: (next, i) => i === 9 ? { dependentSchemas: { a: next } } : next }),
  // Circles that the payload itself is part of, of 65 and of 66 schemas.
  ...hoop('inside', 32, { back: { $ref: 'https://schemas.example.org/checking/inside0/1' } }),
  ...hoop('within', 32, { back: { $ref: 'https://schemas.example.org/checking/within0/1' },
    link: (next, i) => i === 9 ? { anyOf: [next] } : next }),
  // A circle of 62 schemas with a way out of 2 steps, and of 3.
  ...hoop('exit', 31, { more: i => i === 17 ? { out: closed({ a: integer }) } : {} }),
  ...hoop('leave', 31, { more: i => i === 17 ? { out: closed({ a: closed({ b: integer }) }) } : {} }),
  always: { allOf: [local('always')] }
}

// Schemas of this lock that a workflow can name as a payload.
export const payload = name => ({ $ref: 'https://schemas.example.org/checking/' + name + '/1' })
const payloads = Object.fromEntries(['item', 'text', 'limit', 'short', 'tree', 'deep0', 'wheel0', 'typo', 'echo', 'there', 'always',
  'steep0', 'wide0', 'almost', 'any', 'round0', 'flat0', 'aside', 'never0', 'given0', 'inside0', 'within0', 'exit0', 'leave0',
  ...[...staying, ...entering].flatMap(keyword => ['near-' + keyword, 'far-' + keyword, 'self-' + keyword])
].map(name => [name + 'Payload', { $id: payload(name).$ref, $ref: id + '#/$defs/' + name }]))
export const resource = JSON.stringify({ $schema: dialect, $id: id, $defs: {
  ...payloads, text, labels, again: { $ref: '#/$defs/labels' }, item: { $anchor: 'item', ...integer },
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
  'path through alternatives that share each other over 24 levels': [ref('/$defs/fork0'), text, from('/a')],
  'path through 64 steps in a row': [closed({ o: ref('/$defs/almost') }), text, from('/o/a')],
  'path through 65 steps in a row': [closed({ o: ref('/$defs/wide0') }), text, from('/o/a')],
  'reference that cannot be read inside a value': [closed({ o: closed({ a: text, b: text }) }),
    closed({ o: closed({ a: { $ref: id + '#/$defs/text', minLength: 1 }, b: ref('/$defs/none') }) })],
  'circle of two whose second pair is reached twice': [ref('/$defs/ping'), ref('/$defs/tick')],
  'the second pair of a circle of two': [ref('/$defs/pong'), ref('/$defs/tock')],
  'circle of three, asked at the first': [ref('/$defs/rock'), ref('/$defs/gold')],
  'circle of three, asked at the second': [ref('/$defs/paper'), ref('/$defs/silver')],
  'circle of three, asked at the third': [ref('/$defs/shears'), ref('/$defs/bronze')],
  'pair outside a circle that leads into it': [ref('/$defs/door'), ref('/$defs/gate')],
  'two wrong fields in a value that is read whole': [
    closed({ order: closed({ amount: integer, paid: { type: 'boolean' }, note: text }) }),
    closed({ amount: text, paid: { type: 'null' }, note: text }), from('/order')],
  'wrong field two levels inside a value': [closed({ a: closed({ b: closed({ c: integer }) }) }), closed({ a: closed({ b: closed({ c: text }) }) })],
  'missing and extra fields inside a value': [closed({ o: closed({ a: text, z: text }) }), closed({ o: closed({ a: text, b: text }) })],
  'wrong fields inside a value and beside it': [closed({ n: integer, o: closed({ a: integer }) }), closed({ x: text, y: closed({ a: text }) }),
    { object: { x: from('/n'), y: from('/o') } }],
  'two fields of one schema, both wrong': [closed({ price: ref('item'), tax: ref('item') }), closed({ price: ref('/$defs/text'), tax: ref('/$defs/text') })],
  'schema with a wrong field at two places of a value': [closed({ shipping: ref('/$defs/stay'), billing: ref('/$defs/stay') }),
    closed({ shipping: ref('/$defs/stop'), billing: ref('/$defs/stop') })],
  'schema with a wrong field at the places 10 and 2': [closed({ 10: ref('/$defs/stay'), 2: ref('/$defs/stay') }),
    closed({ 10: ref('/$defs/stop'), 2: ref('/$defs/stop') })],
  'schema with a wrong field, certain at the second place only': [closed({ billing: ref('/$defs/stay'), shipping: ref('/$defs/stay') }, ['shipping']),
    closed({ billing: ref('/$defs/stop'), shipping: ref('/$defs/stop') }, [])],
  'schema with a wrong field at two places of two bindings': [closed({ a: ref('/$defs/stay'), b: ref('/$defs/stay') }),
    closed({ x: ref('/$defs/stop'), y: ref('/$defs/stop') }), { object: { x: from('/a'), y: from('/b') } }],
  'wrong field below a schema shared over 16 levels': [ref('/$defs/share0'), ref('/$defs/spoil0')],
  'alternatives that are the same place': [ref('/$defs/twice'), ref('/$defs/brief'), from('/v')],
  'alternatives with equal text at two places': [ref('/$defs/twins'), ref('/$defs/twins/anyOf/0/properties/v'), from('/v')],
  'alternatives that differ only in the order of their keys': [ref('/$defs/mixed'), ref('/$defs/mixed/anyOf/0/properties/v'), from('/v')],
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
  'extra field for certain and another perhaps': [closed({ a: text, x: text, y: text }, ['a', 'x']), closed({ a: text })],
  'missing field for certain in one alternative, perhaps in the other': [
    closed({ o: { anyOf: [closed({ a: text }), closed({ a: text, b: text }, ['a'])] } }), closed({ o: closed({ a: text, b: text, c: text }) })],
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
  'list of literals': [{}, list(text), { array: [literal(1)] }],
  // A value that a binding builds is compared part by part, at every depth.
  'list with one wrong entry': [closed({ a: integer, b: text }), list(text), { array: [from('/b'), from('/a'), literal('x')] }],
  'list for a target with a limit': [{}, { ...list(text), minItems: 1 }, { array: [literal(1)] }],
  'list for a target without items': [{}, { type: 'array' }, { array: [literal(1)] }],
  'choose in a field': [flags, closed({ a: text }), { object: { a: pick(from('/s'), from('/n')) } }],
  'choose in a field, both branches wrong': [flags, closed({ a: text }), { object: { a: pick(from('/n'), from('/n')) } }],
  'choose two levels down': [flags, closed({ o: closed({ a: text }) }), { object: { o: { object: { a: pick(from('/s'), from('/n')) } } } }],
  'choose between literals in a field': [flags, closed({ a: text }), { object: { a: pick(literal('x'), literal(1)) } }],
  'choose between whole objects in a field': [flags, closed({ o: closed({ a: text }) }), { object: { o: pick(from('/o'), from('/w')) } }],
  'choose between objects that are built, in a field': [flags, closed({ o: closed({ a: text }) }),
    { object: { o: pick({ object: { a: from('/s') } }, { object: { a: from('/n'), b: from('/s') } }) } }],
  'choose inside a branch of a choose, in a field': [flags, closed({ a: text }),
    { object: { a: pick(pick(from('/s'), from('/n')), from('/s')) } }],
  'choose in an entry of a list': [flags, list(text), { array: [pick(from('/s'), from('/n'))] }],
  'choose in a field of an entry of a list': [flags, list(closed({ a: text })), { array: [{ object: { a: pick(from('/n'), from('/s')) } }] }],
  // The list of a `project` may be empty, so rule 3 keeps one finding.
  'choose in the body of a project': [closed({ rows: list(flags) }), list(text),
    { project: { source: from('/rows'), body: pick(from('/item/s'), from('/item/n'), '/item/flag') } }],
  'choose in a field for a target that is not compared by field': [flags, { ...closed({ a: text }), minProperties: 1 },
    { object: { a: pick(from('/s'), from('/n')) } }]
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
  '64 steps in a row': ref('/$defs/almost'), '65 steps in a row': ref('/$defs/wide0'),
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
  'wrong branch of a choose in a field': [change('call', s => {
    s.go.input.object.amount = { choose: { when: literal(true), then: from('/input/amount'), else: from('/input/order') } } }),
    'TYPE_MISMATCH', input + '/object/amount/choose/else/from'],
  'wrong entry of a list': [change('collect', s => { s.go.input = { array: [from('/input/items/0'), literal(1)] } }),
    'TYPE_MISMATCH', input + '/array/1/value'],
  'three wrong fields': [change('call', s => {
    s.go.input.object = { order: from('/input/amount'), note: literal('x'), amount: from('/input/total') } }), 'WRONG_FIELDS', input + '/object'],
  'wrong fields in two steps': [change('call', s => {
    s.go.input.object.amount = from('/input/order')
    s.end.return.object.result = literal(1)
  }), 'WRONG_FIELDS', '/steps'],
  'wrong field and missing edge': [change('call', s => {
    delete s.go.error
    s.go.input.object.amount = from('/input/order')
  }), 'WRONG_FIELDS', '/steps/go'],
  'two wrong fields in a value that is read whole': [change('call', s => { s.go.input = literal({ order: 1, amount: 'x' }) }),
    'WRONG_FIELDS', input + '/value'],
  'input and seed of an aggregate': [change('aggregate', s => {
    s.go.input = from('/input/order')
    s.go.aggregate.seed = literal(1)
  }), 'WRONG_FIELDS', '/steps/go'],
  // The document names the steps first, second, handler and b in this order.
  'wrong fields in four steps': [change('sharedHandler', s => {
    s.first.input.object = { order: from('/input/amount'), note: literal('x'), amount: from('/input/order') }
    s.second.input.object.message = from('/input/amount')
    s.handler.route = literal(1)
    s.b.return.object.result = literal(1)
  }), 'WRONG_FIELDS', '/steps']
}

// A workflow that returns its input, to use one schema of this lock as the
// target of a binding. The third entry lists inputs to run it with.
const through = (input, output, steps = { end: { return: from('/input') } }) => ({ schemaVersion: '1.2.0',
  id: 'https://example.org/workflows/checking/1',
  provides: { contract: 'https://contracts.example.org/checking/1', operation: 'pass', interaction: 'requestReply', permissions: [],
    cancellation: 'cooperative', effects: 'none', idempotency: 'natural', input, output, errors: {} },
  requires: {}, start: Object.keys(steps)[0], steps })
const used = {
  'limit without a type': [payload('item'), payload('limit'), [1, -1]],
  'limit beside a reference': [payload('text'), payload('short'), ['a', '']],
  'type that contains itself in a field': [payload('tree'), payload('tree'), [{ value: 1, left: { value: 2 } }]],
  // Nothing describes the input, so the run finds what is absent.
  'input and seed of an aggregate, both absent': [payload('any'), payload('any'), [{}, { list: [1, 2], seed: 0 }], {
    sum: { input: from('/input/list'), aggregate: { state: payload('any'), seed: from('/input/seed'), combine: from('/item') }, success: 'end' },
    end: { return: from('/steps/sum/output') } }],
  // The capture has no value in the first run, so the read below its other
  // field finds nothing. In the second run that read is the wrong field.
  'capture with a wrong field in it, read beside that field': [payload('any'), payload('any'),
    [{ rows: [1], here: {} }, { rows: [1], here: {}, gone: 1 }, { rows: [1], here: { more: 2 }, gone: 1 }], {
      end: { return: { project: { source: from('/input/rows'),
        capture: { k: { object: { gone: from('/input/gone'), here: from('/input/here') } } },
        body: { object: { more: from('/capture/k/here/more'), item: from('/item') } } } } } }],
  '64 steps on the way down': [payload('deep0'), payload('deep0')],
  '64 steps in a row at one value': [payload('almost'), payload('almost'), ['a']],
  'circle of 64 schemas': [payload('wheel0'), payload('wheel0'), [{ next: { next: {} } }]],
  'words that are no keywords': [payload('typo'), payload('typo')],
  'word that is no keyword, in the source alone': [payload('typo'), payload('tree')],
  'alternative that returns to itself': [payload('echo'), payload('text')],
  'references that return to each other': [payload('text'), payload('there')],
  'schema that holds all of itself': [payload('always'), payload('always')],
  '65 steps on the way down': [payload('steep0'), payload('steep0')],
  '65 steps in a row at one value': [payload('wide0'), payload('text')],
  'circle of 66 schemas': [payload('round0'), payload('round0')],
  // What a step is. A boolean schema is none, and neither is a definition.
  '64 steps, then schemas that are true or false': [payload('flat0'), payload('flat0')],
  'definition that no reference names, 65 steps deep and with a word that is no keyword': [payload('aside'), payload('aside'), [1]],
  ...Object.fromEntries([...staying, ...entering].flatMap(keyword => [
    ['64 steps, one of them through ' + keyword, [payload('near-' + keyword), payload('near-' + keyword)]],
    ['65 steps, one of them through ' + keyword, [payload('far-' + keyword), payload('far-' + keyword)]]])),
  ...Object.fromEntries(staying.map(keyword =>
    ['schema that returns to itself through ' + keyword, [payload('self-' + keyword), payload('self-' + keyword)]])),
  ...Object.fromEntries(entering.map(keyword =>
    ['schema that contains itself through ' + keyword, [payload('self-' + keyword), payload('self-' + keyword)]])),
  // What a circle costs: a step for each of its schemas but one, then the
  // longest way out of it.
  'circle of 65 schemas, one step through not': [payload('never0'), payload('never0')],
  'circle of 65 schemas, one step through dependentSchemas': [payload('given0'), payload('given0')],
  'payload in a circle of 65 schemas': [payload('inside0'), payload('inside0'), [{ next: { next: {} } }]],
  'payload in a circle of 66 schemas': [payload('within0'), payload('within0')],
  'circle of 62 schemas with a way out of 2 steps': [payload('exit0'), payload('exit0')],
  'circle of 62 schemas with a way out of 3 steps': [payload('leave0'), payload('leave0')]
}

// Operations over this lock, for runs that end before anything is sent.
const desk = 'https://contracts.example.org/checking/desk/1'
const offered = (operation, fields) => ({ contract: desk, operation, input: order, output: payload('any'), errors: {},
  interaction: 'requestReply', permissions: [], cancellation: 'cooperative', effects: 'read', idempotency: 'natural', ...fields })
export const catalog = [offered('look'), offered('put', { effects: 'write', idempotency: 'keyed', businessKey: '/id' }),
  offered('free', { input: payload('any') }), offered('ask', { input: payload('any'), errors: { refused: payload('any') } })]
// Operations of single runs, by the slot that calls them. They stay out of
// the catalog above, so that the plans of the other runs keep their
// revisions. A run that calls one has its whole catalog as `catalog`.
const single = {
  // A write whose input schema accepts a value without the key.
  keep: [offered('keep', { input: payload('any'), effects: 'write', idempotency: 'keyed', businessKey: '/id' })],
  // A write with an operation that reports what became of an attempt.
  pay: [offered('pay', { input: payload('any'), effects: 'write', idempotency: 'keyed', businessKey: '/id', reconcile: 'payStatus' }),
    offered('payStatus', { input: payload('any') })]
}
const named = (operations, text) => operations.filter(({ operation }) => text.includes('"call":"' + operation + '"'))
// The catalog that a document is compiled with.
export const offeredTo = doc => [...catalog, ...Object.entries(single).flatMap(([slot, operations]) => Object.hasOwn(doc.requires, slot) ? operations : [])]
// A workflow over anything, with the slots that its steps call.
export function calling(steps, output = payload('any')) {
  const doc = through(payload('any'), output, steps)
  const text = JSON.stringify(steps)
  const slots = named([...catalog, ...Object.values(single).map(([operation]) => operation)], text)
  const writes = slots.some(({ effects }) => effects === 'write')
  return { ...doc, provides: { ...doc.provides, effects: writes ? 'write' : slots.length ? 'read' : 'none', ...(writes && { idempotency: 'keyed' }) },
    requires: Object.fromEntries(slots.map(({ operation }) => [operation, { contract: desk, operation }])) }
}
const v = from('/input/v')
const end = { return: literal(1) }
const one = (call, input, more) => ({ go: { call, input, success: 'end', ...more }, end })
const each = (call, input) => one(call, input, { map: { item: call === 'free' ? payload('any') : order, join: 'collect', maxConcurrency: 2 } })
const both = members => ({ both: { parallel: members, join: 'requireAll', maxConcurrency: 2, success: 'end' }, end })
const sum = (input, seed, combine = from('/item'), state = payload('text')) =>
  ({ sum: { input, aggregate: { state, seed, combine }, success: 'end' }, end })
const wait = correlation => ({ hold: { wait: { source: 'https://example.org/events', type: 'order.seen', correlation,
  reply: payload('any'), timeoutMs: 1000 }, received: 'end', timeout: 'end' }, end })
const built = fields => ({ object: Object.fromEntries(Object.entries(fields).map(([key, pointer]) => [key, from(pointer)])) })
// Each run ends with an evaluation fault at its first step, or after the
// answers listed. `found` is what the fault names, in its order.
const faulty = {
  // One problem keeps its own code.
  'decision that is no boolean': [{ go: { decide: v, then: 'end', else: 'end' }, end }, { v: 'yes' }],
  'route on a number': [{ go: { route: v, cases: { a: 'end' }, else: 'end' }, end }, { v: 1 }],
  'wait key that is empty': [wait(v), { v: '' }],
  'wait key that is a number': [wait(v), { v: 1 }],
  // A wait key is read by a binding, so an absent one is a failed read. One
  // that is there and is null is a wrong key.
  'wait key that is absent': [wait(v), {}],
  'wait key that is null': [wait(v), { v: null }],
  'input of a map that is no list': [each('look', v), { v: 'text' }],
  'input of an aggregate that is no list': [sum(v, literal('a')), { v: 'text' }],
  'input of flattenOne that is no list of lists': [{ sum: { input: v, aggregate: 'flattenOne', success: 'end' }, end }, { v: [[1], 2] }],
  'seed that the state refuses': [sum(v, from('/input/seed')), { v: ['a'], seed: 1 }],
  'combined state that the state refuses': [sum(v, literal('a')), { v: ['b', 2, 3] }],
  'input of a call that its schema refuses': [one('look', v), { v: {} }],
  'input of a call that is built and refused': [one('look', built({ id: '/input/v' })), { v: 1 }],
  'result that the output refuses': [{ end: { return: v } }, { v: {} }, [], order],
  'business key that is empty': [one('put', v), { v: { id: '' } }],
  'business key of an item that is empty': [each('put', v), { v: [{ id: 'a' }, { id: '' }, { id: '' }] }],
  // A business key is a member of the input, so an absent one is a wrong
  // key, also where the schema of the input accepts the value without it.
  'business key that is absent from an input that its schema accepts': [one('keep', v), { v: { n: 1 } }],
  'business key that is a number in an input that its schema accepts': [one('keep', v), { v: { id: 7 } }],
  'loop condition that is no boolean': [one('free', v, { loop: { done: from('/state/done'), maxIterations: 2 }, exhausted: 'end' }),
    { v: { done: 'no' } }],
  'result of a loop that does not fit as the next input': [
    one('look', v, { loop: { done: literal(false), maxIterations: 2 }, exhausted: 'end' }), { v: { id: 'a' } }, [{}]],
  // A value has one finding: the first check that fails. The key of a value
  // that its schema refuses is not read, and a list for a map is one value.
  'key of a refused value': [one('put', v), { v: { id: 7 } }],
  'two refused items of a map': [each('look', v), { v: [{}, {}] }],
  // Each check of a map goes over the whole list before the next one.
  'map with an empty key in the first item and a refused second item': [each('put', v), { v: [{ id: '' }, { id: 7 }] }],
  'map with a refused first item and an empty key in the second': [each('put', v), { v: [{ id: 7 }, { id: '' }] }],
  'map with a refused entry and an entry with an absent value': [
    each('look', { array: [from('/input/o'), built({ id: '/input/absent' })] }), { o: {} }],
  // Several problems are listed together, whatever their codes.
  'refused value in the first member and absent value in the second': [
    both({ left: { call: 'look', input: from('/input/o') }, right: { call: 'look', input: built({ id: '/input/absent' }) } }), { o: {} }],
  'absent value in the first member and refused value in the second': [
    both({ left: { call: 'look', input: built({ id: '/input/absent' }) }, right: { call: 'look', input: from('/input/o') } }), { o: {} }],
  'input of an aggregate that is no list and seed that the state refuses': [sum(v, from('/input/seed')), { v: 'text', seed: 1 }],
  'input of an aggregate that is no list and seed that is absent': [sum(v, from('/input/seed')), { v: 'text' }],
  // The members are written z, a. The list is in canonical order.
  'refused value and empty key in members written against the order': [
    both({ z: { call: 'look', input: from('/input/o') }, a: { call: 'put', input: from('/input/k') } }), { o: {}, k: { id: '' } }],
  'empty key and refused value in members written against the order': [
    both({ z: { call: 'put', input: from('/input/k') }, a: { call: 'look', input: from('/input/o') } }), { o: {}, k: { id: '' } }]
}

// Lists inside each other, the innermost empty: a value of so many levels.
export function nested(levels) {
  let value = []
  for (let count = 2; count < levels; count++) value = [value]
  return value
}
const ask = one('ask', from('/input'), { error: 'end', fault: 'end' })
const hold = wait(literal('key'))
const wrapped = { array: [{ array: [v] }] }
const subject = binding => ({ ok: { approval: { subject: binding, permission: 'approve', timeoutMs: 100 },
  approved: 'end', rejected: 'end', timeout: 'end' }, end })
const answer = (value, failure) => run => { run.settle(run.claim(), value, failure) }
// An event that no host records, for a replay to refuse.
const forged = (kind, value, more) => run => ({ kind, delivery: run.claim(), payload: run.store(value), ...more })
const reply = value => ({ kind: 'reply', source: 'https://example.org/events', type: 'order.seen', correlation: 'key', value })
const signal = (run, value) => ({ request: run.read().ready[0].effect, elapsedMs: 5, id: 'hold', ...reply(value) })
// A write that is left uncertain, and the report that says it was done.
const pay = one('pay', from('/input'), { fault: 'end' })
const report = output => ({ key: 'k', status: 'completed', output })
function unsure(run) {
  const delivery = run.claim()
  run.append({ kind: 'uncertain', delivery })
  return delivery
}
// Two calls that each answer with a value of 128 levels, and a step that
// reads from what the join made of them.
const twice = (join, reads, more) => ({ go: { call: 'free', input: literal([1, 2]), map: { item: payload('any'), join, maxConcurrency: 2 }, success: 'use' },
  use: { call: 'free', input: typeof reads === 'string' ? from(reads) : reads, success: 'end', ...more }, end })
const again = { map: { item: payload('any'), join: 'requireAll', maxConcurrency: 2 } }
// One call that answers with a value of 128 levels, and the same step after it.
const once = reads => ({ go: { call: 'free', input: literal(1), success: 'use' }, use: twice('collect', reads).use, end })
// A loop whose second call fails with a declared error of 128 levels after a
// state of 128 levels.
const turns = reads => ({ go: { call: 'ask', input: from('/input'), loop: { done: from('/state/done'), maxIterations: 3 },
  success: 'end', exhausted: 'end', error: 'use', fault: 'end' }, use: twice('collect', reads).use, end })
function failing(run) {
  run.settle(run.claim(), { done: false, v: nested(127) })
  run.settle(run.claim(), nested(128), { classification: 'declared', code: 'refused' })
}
// Answer every call that is ready, the first two with 128 levels.
function deep(run) {
  for (const request of run.read().ready) run.claim(request)
  for (const { delivery } of run.history.events.filter(event => event.kind === 'claimed')) run.settle(delivery, nested(128))
}
const then = (first, value = 1) => run => {
  first(run)
  if (run.read().ready.length) run.settle(run.claim(), value)
}
// A value at the limit of 128 levels and one beyond it, for each way into a
// run: the steps, the input, and what the host does next. A fourth entry is
// the code with which a replay refuses the record.
const depths = {
  'input of 128 levels': [{ end }, nested(128)],
  'input of 129 levels': [{ end }, nested(129)],
  'subject of 128 levels': [subject({ array: [v] }), { v: nested(127) }],
  'subject of 129 levels': [subject(wrapped), { v: nested(127) }],
  'result of 128 levels': [{ end: { return: { array: [v] } } }, { v: nested(127) }],
  'result of 129 levels': [{ end: { return: wrapped } }, { v: nested(127) }],
  'seed of 128 levels': [sum(literal([]), { array: [v] }, from('/state'), payload('any')), { v: nested(127) }],
  'seed of 129 levels': [sum(literal([]), wrapped, from('/state'), payload('any')), { v: nested(127) }],
  'combined state of 128 levels': [sum(from('/input'), literal(1), { array: [from('/item')] }, payload('any')), [nested(127)]],
  'combined state of 129 levels': [sum(from('/input'), literal(1), { array: [{ array: [from('/item')] }] }, payload('any')), [nested(127)]],
  // The report as a whole is counted. Its output has one level less.
  'status report of 128 levels': [pay, { id: 'k' }, run => { run.settle(unsure(run), nested(127), undefined, report(nested(127))) }],
  'status report of 129 levels, recorded as evidence': [pay, { id: 'k' },
    run => ({ kind: 'succeeded', delivery: unsure(run), payload: run.store(nested(128)), evidence: run.store(report(nested(128))) }), 'INVALID_EVIDENCE'],
  // Values that the engine assembles from answers of 128 levels are deeper.
  // A part of them can be read. A binding that reads one whole has built a
  // value of more than 128 levels.
  'two outputs of 128 levels, one of them read': [twice('requireAll', '/steps/go/output/0'), {}, then(deep)],
  'two outputs of 128 levels, the list of them read': [twice('requireAll', '/steps/go/output'), {}, then(deep)],
  'two outputs of 128 levels, a second map over the list of them': [twice('requireAll', '/steps/go/output', again), {}, then(deep)],
  // Only what a binding gives is checked, not what it goes through.
  'two outputs of 128 levels, a part of each taken by a project over the list': [
    twice('requireAll', { project: { source: from('/steps/go/output'), body: from('/item/0') } }), {}, then(deep)],
  'two collected outputs of 128 levels, the value of one member read': [twice('collect', '/steps/go/output/1/value'), {}, then(deep)],
  'two collected outputs of 128 levels, one member read': [twice('collect', '/steps/go/output/1'), {}, then(deep)],
  'output of 128 levels, the value of the outcome read': [once('/steps/go/outcome/value'), {}, then(deep)],
  'output of 128 levels, the outcome read': [once('/steps/go/outcome'), {}, then(deep)],
  'output of 128 levels, the entry record read': [once('/entry'), {}, then(deep)],
  'failed loop with a state of 128 levels, the state in its progress read': [turns('/steps/go/outcome/value/state'), { done: false }, then(failing)],
  'failed loop with a state of 128 levels, its progress read': [turns('/steps/go/outcome/value'), { done: false }, then(failing)],
  'output of 128 levels': [ask, {}, answer(nested(128))],
  'output of 129 levels, recorded as an answer that cannot be used': [ask, {},
    answer({}, { classification: 'invalidOutput', code: 'INVALID_OUTPUT' })],
  'output of 129 levels, recorded as a success': [ask, {}, forged('succeeded', nested(129))],
  'declared error of 128 levels': [ask, {}, answer(nested(128), { classification: 'declared', code: 'refused' })],
  'declared error of 129 levels, recorded as an answer that cannot be used': [ask, {},
    answer({}, { classification: 'invalidOutput', code: 'INVALID_ERROR' })],
  'declared error of 129 levels, recorded as declared': [ask, {},
    forged('failed', nested(129), { classification: 'declared', code: 'refused' })],
  'reply of 128 levels': [hold, {}, run => { run.signal(reply(nested(128)), () => true) }],
  'reply of 129 levels': [hold, {}, run => forged('succeeded', signal(run, nested(129)))(run)]
}

export function vectors() {
  const sources = new Map([[id, Buffer.from(resource)]])
  // Each case is asked on a checker of its own, so none can lean on another.
  const bindings = Object.entries(pairs).map(([name, [source, target, binding = from('')]]) => {
    const { status, findings } = checker({ lock, sources })(binding, source, target)
    return { name, source, target, binding, status, findings }
  })
  const check = checker({ lock, sources })
  const schemas = Object.entries(used).map(([name, [input, output, inputs = [], steps]]) => {
    const doc = through(input, output, steps)
    try {
      const { bundle, diagnostics: findings } = compile(JSON.stringify(doc), { catalog: [], catalogIntegrity: catalogDigest([]), lock, sources })
      return { name, document: doc, findings, runs: inputs.map(input => {
        const { status, value } = fixture(input, bundle, digest('checking deployment'), { sources }).read()
        return { input, status, value }
      }) }
    } catch ({ code, names }) {
      if (!names) throw Error(name + ': ' + code)
      return { name, document: doc, error: code, names }
    }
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
  const faults = Object.entries(faulty).map(([name, [steps, input, answers = [], output]]) => {
    const doc = calling(steps, output)
    const operations = offeredTo(doc)
    const { bundle } = compile(JSON.stringify(doc), { catalog: operations, catalogIntegrity: catalogDigest(operations), lock, sources })
    const run = fixture(input, bundle, digest('checking deployment'), { sources, record: true })
    for (const answer of answers) run.settle(run.claim(), answer)
    const { status, value } = run.read()
    if (status !== 'terminated' || value.fault !== 'evaluation') throw Error(name + ': ' + status)
    return { name, document: doc, ...(operations.length > catalog.length && { catalog: operations }), input, answers, value }
  })
  const levels = Object.entries(depths).map(([name, [steps, input, act = () => {}, refusal = 'INVALID_PAYLOAD']]) => {
    const doc = calling(steps)
    const operations = offeredTo(doc)
    const own = operations.length > catalog.length && { catalog: operations }
    const { bundle } = compile(JSON.stringify(doc), { catalog: operations, catalogIntegrity: catalogDigest(operations), lock, sources })
    const run = fixture(input, bundle, digest('checking deployment'), { sources, record: true })
    let history = run.history
    const stored = () => Object.fromEntries([...run.payloads].map(([key, bytes]) => [key, bytes.toString()]))
    try {
      const event = act(run)
      if (event) {
        history = { ...history, events: [...history.events, { ...event, sequence: history.events.length + 1 }] }
        run.fold(history, run.admission, run.payloads)
        throw Error(name + ' was accepted')
      }
      // A run that waits is kept as it stands.
      if (run.read().status !== 'pending') run.finish()
      return { name, document: doc, ...own, history, payloads: stored(), expected: run.read() }
    } catch ({ message }) {
      if (message !== refusal) throw Error(name + ': ' + message)
      return { name, document: doc, ...own, history, payloads: stored(), error: message }
    }
  })
  const locked = deps()
  return { lock, resource, catalog, bindings, rejections, schemas, faults, levels,
    scopes: scopes.map(([name, step]) => {
      const { plan } = compilePlan(JSON.stringify(document(documents[name])), locked)
      return { plan: name, step, schema: stepTypes(plan, planGraph(plan)).get(step) }
    }),
    combines: Object.entries(combines).map(([name, [input, combine]]) => {
      const { status, findings } = check(combine, combineScope(check, input, text), text)
      return { name, input, state: text, combine, status, findings }
    }),
    sets: Object.entries(sets).map(([name, schema]) => ({ name, schema, members: check.members(schema) ?? null })) }
}

if (import.meta.main) writeFileSync(new URL('../conformance/checking.json', import.meta.url), JSON.stringify(vectors(), null, 2) + '\n')
