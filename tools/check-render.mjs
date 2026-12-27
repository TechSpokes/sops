import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

// Optional integration test. Keep browser dependencies outside the core suite.
const [, , directory, executablePath, output] = process.argv
const vendor = createRequire(resolve(directory, 'package.json'))
const { chromium } = vendor('playwright-core')
const browser = await chromium.launch({ executablePath })
try {
  const page = await browser.newPage()
  await page.setContent('<style>body{display:flex;align-items:flex-start;gap:12px}section{display:grid;gap:18px}svg{max-width:560px;height:auto;max-height:720px}</style>')
  await page.addScriptTag({ path: resolve(directory, 'node_modules/mermaid/dist/mermaid.min.js') })
  await page.evaluate(htmlLabels => window.mermaid.initialize({
    startOnLoad: false, securityLevel: 'strict', htmlLabels, flowchart: { useMaxWidth: false }
  }), !process.argv.includes('--svg-text'))
  for (const slug of ['coffee','review','advanced']) {
    const doc = readFileSync(new URL('../docs/' + slug + '-views.md', import.meta.url), 'utf8')
    const blocks = [...doc.matchAll(/```mermaid\r?\n([\s\S]*?)```/g)]
    assert.equal(blocks.length, 3)
    await page.evaluate(() => document.body.append(document.createElement('section')))
    for (const [i, [, source]] of blocks.entries()) {
      const counts = await page.evaluate(async ([id, code]) => {
        const { svg } = await window.mermaid.render(id, code)
        const host = document.querySelector('section:last-of-type')
        host.insertAdjacentHTML('beforeend', svg)
        const root = document.getElementById(id)
        const bounds = root.getBoundingClientRect()
        const nodes = [...root.querySelectorAll('g.node')]
        for (const node of [...nodes, ...root.querySelectorAll('text,foreignObject')]) {
          const box = node.getBoundingClientRect()
          if (!box.width || !box.height || box.left < bounds.left - 1 || box.right > bounds.right + 1 ||
              box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1) throw Error('Clipped ' + node.textContent)
        }
        return [nodes.length, root.querySelectorAll('path.flowchart-link').length]
      }, [slug + i, source])
      assert.deepEqual(counts, [source.match(/\["/g)?.length ?? 0, source.match(/-->/g)?.length ?? 0])
      console.log(slug, i, counts)
    }
  }
  if (output) await page.screenshot({ path: output, fullPage: true })
} finally {
  await browser.close()
}
