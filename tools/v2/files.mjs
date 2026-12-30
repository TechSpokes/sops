// Takes a document of version 2.0.0 apart into one file for each unit, and
// puts it together again. See "A system in several files" in docs/v2/document.md.
//
//   node tools/v2/files.mjs split examples/v2/refund/sops.yaml parts
//   node tools/v2/files.mjs combine parts/sops.yaml refund.yaml
//
// The folder that `split` writes needs nothing beside it: the root is
// `sops.yaml`, the schemas are in `schemas.yaml`, and each unit has a file
// that is a complete document. `combine` writes everything into one file.
// Comments stay, except those of a file that uses YAML anchors.
//
// No network access, clock or random source.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Document, isMap, isScalar, isSeq, parseDocument, visit } from 'yaml'
import { check } from './check.mjs'
import { readSystem } from './read.mjs'

const ADDRESS = /^[a-z][a-z0-9+.-]*:/i
// What leads nowhere cannot be moved. Everything else that the check finds is the same before and after.
const LEADS_NOWHERE = ['MALFORMED', 'DUPLICATE_ID', 'UNKNOWN_UNIT', 'UNKNOWN_SCHEMA']

const at = (map, key) => isMap(map) ? map.get(key, true) : undefined
const items = seq => isSeq(seq) ? seq.items : []
const text = node => isScalar(node) ? node.value : undefined
const partsOf = pointer => pointer.split('/').slice(1).map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'))
const pointerOf = parts => parts.map(part => `/${part.replace(/~/g, '~0').replace(/\//g, '~1')}`).join('')
const reference = (to = '') => new Document().createNode({ $ref: to }, { flow: true })

// A name that is not taken yet.
const free = (name, taken) => {
  let one = name
  for (let count = 2; taken(one); count++) one = `${name}-${count}`
  return one
}

// The document with every unit in its place. Its references are not text any
// more: `leads` says for each where it leads, whatever file it was written in.
function gather(file) {
  const wrong = check(readSystem(file)).filter(({ code }) => LEADS_NOWHERE.includes(code))
  if (wrong.length) throw new Error(wrong.map(({ code, at, detail }) => `${code} ${at}\n  ${detail}`).join('\n'))

  const files = new Map()
  const leads = new Map() // the node of a reference -> { path, pointer }
  const read = path => {
    if (files.has(path)) return files.get(path)
    let document = parseDocument(readFileSync(path, 'utf8'))
    // An anchor cannot be moved to another file. What it stands for can.
    let aliases = false
    visit(document, { Alias() { aliases = true } })
    if (aliases) document = new Document(document.toJS(), { aliasDuplicateObjects: false })
    visit(document, { Pair(_, { key, value }) {
      const to = text(value)
      if (text(key) !== '$ref' || typeof to !== 'string' || ADDRESS.test(to)) return
      const [other, pointer = ''] = to.split('#')
      leads.set(value, { path: other ? resolve(dirname(path), other) : path, pointer })
    } })
    files.set(path, document)
    return document
  }

  const enclose = unit => {
    for (const [index, item] of items(at(unit, 'units')).entries()) {
      const lead = leads.get(at(item, '$ref'))
      if (!lead) { if (isMap(item)) enclose(item); continue }
      const { contents: own, commentBefore } = read(lead.path)
      own.delete('sops')
      own.commentBefore ??= commentBefore
      unit.get('units').items[index] = enclose(own)
    }
    return unit
  }
  const path = resolve(file)
  const document = read(path)
  enclose(document.contents)
  return { document, files, leads, read }
}

// Every schema of the system in one list, each under a name of its own. The
// answer writes the references of a node, which then lead into `place`.
function collect({ files, leads, read }) {
  const schemas = new Document({}).contents
  const names = new Map() // where a schema was -> its name
  const renamed = []
  const seen = new Set()

  // A file keeps the order of its schemas, and those that nothing refers to.
  const all = path => {
    if (seen.has(path)) return
    seen.add(path)
    for (const { key } of at(at(read(path).contents, 'components'), 'schemas')?.items ?? []) keep(path, ['components', 'schemas', String(text(key))])
  }
  const keep = (path, parts) => {
    const where = `${path}#${pointerOf(parts)}`
    if (names.has(where)) return names.get(where)
    const node = read(path).getIn(parts, true)
    if (node === undefined) throw new Error(`UNKNOWN_SCHEMA ${where}`)
    const wanted = parts.at(-1) ?? basename(path, extname(path))
    const name = free(wanted, one => schemas.has(one))
    names.set(where, name)
    if (name !== wanted) renamed.push({ path, name: wanted, to: name })
    const pair = schemas.items[schemas.items.push(new Document().createPair(name, null)) - 1]
    pair.value = node
    const holder = parts.length ? read(path).getIn(parts.slice(0, -1), true) : null
    const written = holder?.items.find(({ key }) => String(text(key)) === wanted)?.key
    pair.key.commentBefore = written?.commentBefore
    pair.key.spaceBefore = written?.spaceBefore
    follow(node, '')
    return name
  }
  const target = ({ path, pointer }) => {
    all(path)
    const parts = partsOf(pointer)
    const own = parts[0] === 'components' && parts[1] === 'schemas' && parts.length > 2 ? 3 : parts.length
    return pointerOf(['components', 'schemas', keep(path, parts.slice(0, own)), ...parts.slice(own)])
  }
  const follow = (node, place) => visit(node, { Scalar(_, scalar) {
    const lead = leads.get(scalar)
    if (!lead) return
    leads.delete(scalar)
    scalar.value = `${place}#${target(lead)}`
  } })
  for (const path of [...files.keys()]) all(path)
  return { schemas, renamed, follow, add: (name, node) => { schemas.set(free(name, one => schemas.has(one)), node) } }
}

// What a unit passes to a procedure of another unit, and needs back from it,
// is written in the context of that procedure. In a file of its own the unit
// does not have that context, so its steps say it themselves.
function writeContracts({ document, leads, read }) {
  const procedures = new Map()
  const steps = []
  const walk = unit => {
    const own = items(at(unit, 'procedures')).filter(isMap)
    for (const procedure of own) {
      const id = text(at(procedure, 'id'))
      procedures.set(id, procedure)
      for (const { key, value } of at(procedure, 'steps').items) {
        if (isMap(value)) steps.push({ step: value, address: `${id}.${text(key)}`, own: own.map(one => text(at(one, 'id'))) })
      }
    }
    items(at(unit, 'units')).forEach(walk)
  }
  walk(document.contents)

  // Where the schema of `parameters` or `data` is, in the schema of a context.
  const find = (lead, part, chain = []) => {
    const where = lead && `${lead.path}#${lead.pointer}`
    const node = lead && !chain.includes(where) ? read(lead.path).getIn(partsOf(lead.pointer), true) : null
    if (!isMap(node)) return []
    const inside = pointer => ({ path: lead.path, pointer: `${lead.pointer}${pointer}` })
    const member = at(at(node, 'properties'), part)
    return [
      ...find(leads.get(at(node, '$ref')), part, [...chain, where]),
      ...(member ? [(member.items?.length === 1 && leads.get(at(member, '$ref'))) || inside(`/properties/${part}`)] : []),
      ...items(at(node, 'allOf')).flatMap((_, index) => find(inside(`/allOf/${index}`), part, [...chain, where]))
    ]
  }
  // Data of several procedures comes back together. A schema that allows its own members only refuses that.
  const closed = lead => {
    const node = read(lead.path).getIn(partsOf(lead.pointer), true)
    const next = leads.get(at(node, '$ref'))
    return ['additionalProperties', 'unevaluatedProperties'].some(key => at(node, key)) || (next ? closed(next) : false)
  }
  const refer = lead => {
    const node = reference()
    leads.set(at(node, '$ref'), lead)
    return node
  }

  const more = []
  for (const { step, address, own } of steps) {
    const calls = at(step, 'calls')
    const asked = (isSeq(calls) ? calls.items : [calls ?? at(step, 'triggers')]).map(text).filter(Boolean)
    if (!asked.length || asked.every(id => own.includes(id))) continue
    for (const [word, part] of [['passes', 'parameters'], ['expects', 'data']]) {
      if (step.has(word) || (word === 'expects' && !calls)) continue
      const found = asked.map(id => find(leads.get(at(at(at(procedures.get(id), 'context'), 'schema'), '$ref')), part))
      // Without a schema on the other side, or with several, there is nothing to write down.
      if (found.some(one => one.length !== 1)) continue
      const sides = [...new Map(found.flat().map(lead => [`${lead.path}#${lead.pointer}`, lead])).values()]
      if (sides.length === 1) step.set(word, refer(sides[0]))
      else if (part === 'parameters' || !sides.some(closed)) {
        const together = new Document({ allOf: [] }).contents
        together.get('allOf').items.push(...sides.map(refer))
        const link = reference()
        step.set(word, link)
        more.push({ name: `${address}.${word}`, node: together, link })
      }
    }
  }
  return more
}

const print = document => document.toString({ lineWidth: 0 })
const folderOfSchemas = schemas => {
  const document = new Document({ openapi: '3.2.0', info: { title: 'Schemas', version: '2.0.0' }, paths: {}, components: {} })
  document.get('components').set('schemas', schemas)
  return document
}

const allUnits = unit => [unit, ...items(at(unit, 'units')).filter(isMap).flatMap(allUnits)]
const withoutSchemas = document => allUnits(document.contents).forEach(unit => unit.delete('components'))

// The files of the folder: name -> text.
export function split(file) {
  const system = gather(file)
  const { document } = system
  const more = writeContracts(system)
  const { schemas, renamed, follow } = collect(system)
  for (const { name, node, link } of more) {
    const own = free(name, one => schemas.has(one))
    schemas.set(own, node)
    follow(node, '')
    at(link, '$ref').value = `schemas.yaml#${pointerOf(['components', 'schemas', own])}`
  }
  follow(document.contents, 'schemas.yaml')
  withoutSchemas(document)

  const root = text(document.get('id', true))
  const files = new Map([['sops.yaml', document], ['schemas.yaml', folderOfSchemas(schemas)]])
  const cut = unit => {
    for (const [index, item] of items(at(unit, 'units')).entries()) {
      if (!isMap(item)) continue
      const id = text(at(item, 'id'))
      const name = (id.startsWith(`${root}.`) ? id.slice(root.length + 1) : id).replace(/[^\w.-]/g, '-')
      // Some file systems do not tell upper from lower case.
      const taken = one => [...files.keys()].some(other => other.toLowerCase() === `${one}.yaml`.toLowerCase())
      const own = new Document({ sops: '2.0.0' })
      const place = `${free(name, taken)}.yaml`
      files.set(place, own)
      own.commentBefore = item.commentBefore
      own.contents.items.push(...item.items)
      own.contents.items[1].key.spaceBefore = false
      unit.get('units').items[index] = reference(place)
      cut(own.contents)
    }
  }
  cut(document.contents)
  return { files: new Map([...files].map(([name, one]) => [name, print(one)])), renamed }
}

// The document in one file, as text.
export function combine(file, json = false) {
  const system = gather(file)
  const { schemas, renamed, follow } = collect(system)
  const { document } = system
  follow(document.contents, '')
  withoutSchemas(document)
  if (schemas.items.length) {
    const components = new Document({}).contents
    components.set('schemas', schemas)
    document.set('components', components)
  }
  return { text: json ? `${JSON.stringify(document.toJS(), null, 2)}\n` : print(document), renamed }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [word, file, to] = process.argv.slice(2)
  if (!to || !['split', 'combine'].includes(word)) {
    console.error('USAGE node tools/v2/files.mjs split <document> <folder>\n      node tools/v2/files.mjs combine <document> <file>')
    process.exit(2)
  }
  const tell = renamed => renamed.forEach(({ path, name, to }) => console.log(`The schema ${name} of ${path} is now ${to}: the name was taken`))
  try {
    if (word === 'split') {
      if (existsSync(to) && readdirSync(to).length) throw new Error(`NOT_EMPTY ${to} holds files already`)
      const { files, renamed } = split(file)
      mkdirSync(to, { recursive: true })
      for (const [name, text] of files) { writeFileSync(join(to, name), text); console.log(join(to, name)) }
      tell(renamed)
    } else {
      if (existsSync(to)) throw new Error(`EXISTS ${to} is there already`)
      const { text, renamed } = combine(file, extname(to) === '.json')
      writeFileSync(to, text)
      console.log(to)
      tell(renamed)
    }
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
