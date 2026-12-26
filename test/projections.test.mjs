import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { coffee, review } from '../tools/example-graphs.mjs'
import { views } from '../tools/views.mjs'

for (const [slug, load, size] of [['coffee', coffee, 11], ['review', review, 3]]) {
  test(slug + ' links each step to its definition', () => {
    const { graph, links } = load()
    const page = new URL('../docs/' + slug + '-views.md', import.meta.url)
    const md = readFileSync(page, 'utf8')
    assert.equal(Object.keys(graph.steps).length, size)
    assert.equal(md.match(/#L\d+/g).length, size)
    for (const [name, step] of Object.entries(graph.steps)) {
      assert.ok(md.includes('[s_' + name + '](' + links[name] + ')'))
      const [file, line] = links[name].split('#L')
      const key = readFileSync(new URL(file, page), 'utf8').split('\n')[Number(line)-1].trim().split(':')[0]
      if (slug === 'review') assert.equal(JSON.parse(key), name)
      else assert.equal((step.actor + 'Step' + key.replaceAll('_','')).toLowerCase(), name.toLowerCase())
    }
  })

  test(slug + ' includes exactly the resolved nodes and edges in each view', () => {
    const { graph } = load()
    const diagrams = views(graph)
    const expected = { control: [], lineage: [], ports: [] }
    for (const [name, step] of Object.entries(graph.steps)) {
      const id = 's_' + name
      for (const exit of step.exits) expected.control.push([id, exit.label, 's_' + exit.target])
      if (step.port) expected.ports.push([id, 'requires', 'p_' + step.port])
      if (step.binding) {
        for (const { from } of Object.values(step.binding.object ?? [step.binding])) {
          const [, root, key, field] = from.split('/')
          expected.lineage.push(root === 'input' ? ['input', key ?? 'input', id] : ['s_' + key, field, id])
        }
      }
    }
    for (const [kind, text] of Object.entries(diagrams)) {
      const nodes = [...text.matchAll(/^  (\w+)\["/gm)].map(m => m[1])
      const edges = [...text.matchAll(/^  (\w+) -->\|"(.+)"\| (\w+)$/gm)].map(m => m.slice(1))
      assert.deepEqual(edges.sort(), expected[kind].sort())
      assert.deepEqual(nodes, [...new Set(expected[kind].flatMap(([a,,b]) => [a,b]))].sort())
    }
  })
}

test('coffee branches on payment, returns twice and retains both printer calls', () => {
  const { control, ports } = views(coffee().graph)
  assert.match(control, /s_cashierStepProcessOrder -->\|"error"\| s_cashierStepPaymentFailed/)
  assert.match(control, /s_registerStepTerminate -->\|"return"\| s_cashierStepCallBarista/)
  assert.match(control, /s_baristaStepFinish -->\|"return"\| s_cashierStepComplete/)
  assert.equal(ports.match(/\| p_baristaPrinter/g).length, 2)
})

test('wide graphs preserve multiplicity and order independence', () => {
  const start = { actor: 'A', label: 'dispatch', exits: [] }
  const steps = { start }
  for (let i = 0; i < 1000; i++) {
    const target = 'item' + i
    start.exits.push({ target, label: 'route', produces: true })
    steps[target] = { actor: 'B', label: 'receive', exits: [], terminal: true,
      port: 'shared', reads: ['/steps/start/output'] }
  }
  const result = views({ start: 'start', steps })
  for (const text of Object.values(result)) assert.equal(text.match(/-->/g).length, 1000)
  start.exits.reverse()
  assert.deepEqual(views({ start: 'start', steps }), result)
})

test('reject syntax in identifiers and encode hostile metadata', () => {
  const { graph } = review()
  assert.throws(() => views(graph, { controlDirection: 'LR\nclick' }), /INVALID_DIRECTION/)
  graph.steps.review.actor = '<img>\n%%'
  graph.steps.review.map.join = '"]\nclick'
  assert.doesNotMatch(views(graph).control, /<img>|%%|\nclick/)
  graph.steps.review.port = 'p\nclick'
  assert.throws(() => views(graph), /INVALID_PORT/)
})
