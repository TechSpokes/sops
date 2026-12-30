// Reads what schemas say about the values they accept, without a value.
// Two schemas are compared to find what can never fit. When a schema leaves a
// question open, the answer is that everything may fit.
//
// A view is a schema and the file it is in: { node, path }. A view can also be
// made of others: { all: views } must all hold, and one of { any: views } holds.
import { written } from './read.mjs'

const KINDS = {
  null: ['null'], boolean: ['boolean'], object: ['object'], array: ['array'],
  string: ['string'], integer: ['integer'], number: ['integer', 'fraction']
}
const ALL = [...new Set(Object.values(KINDS).flat())]
const WORDS = { null: 'null', boolean: 'true or false', object: 'an object', array: 'a list', string: 'a text', integer: 'a whole number', fraction: 'a number' }
const isPosition = name => /^\d+$/.test(name)
const list = value => Array.isArray(value) ? value : []
const kindOf = value => value === null ? 'null' : Array.isArray(value) ? 'array'
  : typeof value !== 'number' ? typeof value : Number.isInteger(value) ? 'integer' : 'fraction'

export const words = kinds => kinds.length === ALL.length ? 'anything'
  : kinds.filter(kind => kind !== 'integer' || !kinds.includes('fraction')).map(kind => WORDS[kind]).join(' or ') || 'nothing'

export function createFit(locate) {
  // What must hold beside the keywords of the node itself.
  const beside = ({ node, path, all }) => {
    if (all) return all
    if (!written(node)) return []
    const views = nodes => list(nodes).map(part => ({ node: part, path }))
    const target = typeof node.$ref === 'string' ? locate(node, path) : null
    return [
      ...(target ? [{ node: target.node, path: target.path }] : []),
      ...views(node.allOf),
      ...['anyOf', 'oneOf'].filter(word => Array.isArray(node[word])).map(word => ({ any: views(node[word]) }))
    ]
  }
  // Asks a view and everything beside it. A schema that leads back to itself says nothing new.
  const ask = (view, own, together, either, chain = []) => {
    if (view.any) return either(view.any.map(one => ask(one, own, together, either, chain)))
    if (view.node && chain.includes(view.node)) return own({})
    const next = view.node ? [...chain, view.node] : chain
    return together([own(written(view.node) || view.node === false ? view.node : {}), ...beside(view).map(one => ask(one, own, together, either, next))])
  }

  // The kinds of value the schema may accept.
  const kinds = view => ask(view,
    node => {
      if (node === false) return []
      let own = ALL
      if (node.type !== undefined) own = [node.type].flat().flatMap(type => KINDS[type] ?? [])
      const only = 'const' in node ? [node.const] : node.enum
      return Array.isArray(only) ? own.filter(kind => only.some(value => kindOf(value) === kind)) : own
    },
    answers => ALL.filter(kind => answers.every(answer => answer.includes(kind))),
    answers => ALL.filter(kind => answers.some(answer => answer.includes(kind))))

  // The only values the schema accepts, or null when it does not list them.
  const values = view => ask(view,
    node => !node ? null : 'const' in node ? [node.const] : Array.isArray(node.enum) ? node.enum : null,
    answers => answers.find(answer => answer) ?? null,
    answers => answers.every(answer => answer) ? answers.flat() : null)

  // The members an object must have.
  const required = view => ask(view,
    node => list(node.required),
    answers => [...new Set(answers.flat())],
    answers => answers.length ? answers[0].filter(name => answers.every(answer => answer.includes(name))) : [])

  // The schema of a part. False when the schema names its parts and not this one.
  // Null when it leaves the question open.
  const part = (view, find) => {
    if (view.any) {
      const answers = view.any.map(one => part(one, find))
      if (answers.includes(null)) return null
      const named = answers.filter(Boolean)
      return named.length > 1 ? { any: named } : named[0] ?? false
    }
    const seen = [], answers = []
    const visit = one => {
      if (one.any) { answers.push(part(one, find)); return }
      if (one.node) { if (seen.includes(one.node)) return; seen.push(one.node); if (written(one.node)) answers.push(find(one)) }
      beside(one).forEach(visit)
    }
    visit(view)
    const named = answers.filter(Boolean)
    return named.length > 1 ? { all: named } : named[0] ?? (answers.includes(false) ? false : null)
  }
  const member = (view, name) => part(view, ({ node, path }) => {
    if (written(node.properties) && Object.hasOwn(node.properties, name)) return { node: node.properties[name], path }
    if (written(node.additionalProperties)) return { node: node.additionalProperties, path }
    if (written(node.items) && isPosition(name)) return { node: node.items, path }
    return written(node.properties) && !node.patternProperties ? false : null
  })
  const items = view => part(view, ({ node, path }) => written(node.items) && !node.prefixItems ? { node: node.items, path } : null)

  // Why no value fits both schemas, or null. With `whole`, the first schema is
  // all that says what is there: a member it does not name is not there.
  const conflict = (one, other, whole, at = '', depth = 0) => {
    if (depth > 8 || (one.node && one.node === other.node)) return null
    const here = at || 'it'
    const [mine, yours] = [kinds(one), kinds(other)]
    const common = mine.filter(kind => yours.includes(kind))
    if (!common.length) return `${here} is ${words(mine)}, and must be ${words(yours)}`
    const [ours, theirs] = [values(one), values(other)]
    if (ours && theirs && !ours.some(value => theirs.some(allowed => JSON.stringify(allowed) === JSON.stringify(value)))) {
      return `${here} is one of ${ours.join(', ')}, and must be one of ${theirs.join(', ')}`
    }
    if (common.length > 1) return null
    if (common[0] === 'array') {
      const [each, wanted] = [items(one), items(other)]
      return each && wanted ? conflict(each, wanted, whole, `an item of ${here}`, depth + 1) : null
    }
    if (common[0] !== 'object') return null
    const needed = required(other)
    for (const name of new Set([...needed, ...required(one)])) {
      const [there, wanted] = [member(one, name), member(other, name)]
      if (whole && there === false && needed.includes(name)) return `${here} must have \`${name}\`, and nothing says that it does`
      const why = there && wanted ? conflict(there, wanted, whole, at ? `\`${name}\` of ${at}` : `\`${name}\``, depth + 1) : null
      if (why) return why
    }
    return null
  }

  return { kinds, required, member, items, conflict }
}
