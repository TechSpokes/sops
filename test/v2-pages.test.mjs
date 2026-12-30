// The pages of version 2.0 lead somewhere, and the commands on the page about
// the tools run.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n').replace(/^```[^]*?^```$/gm, '')
// The name GitHub gives to a heading.
const anchors = file => [...read(file).matchAll(/^#+ (.*)$/gm)].map(([, title]) =>
  title.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replaceAll(' ', '-'))

test('every link of the pages leads somewhere', () => {
  const pages = readdirSync(join(root, 'docs/v2')).map(name => join(root, 'docs/v2', name))
  for (const page of [...['README.md', 'conformance/v2/README.md', 'skills/sops-describe/SKILL.md'].map(name => join(root, name)), ...pages]) {
    for (const [, link] of read(page).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^https?:/.test(link)) continue
      const [path, anchor] = link.split('#')
      const file = path ? resolve(dirname(page), path) : page
      assert.ok(existsSync(file), `${page}: ${link}`)
      if (anchor) assert.ok(anchors(file).includes(anchor), `${page}: ${link}`)
    }
  }
})

test('the commands on the page about the tools run', () => {
  const folder = mkdtempSync(join(tmpdir(), 'sops-tools-'))
  try {
    const page = readFileSync(join(root, 'docs/v2/tools.md'), 'utf8').replaceAll('\r\n', '\n')
    const commands = [...page.matchAll(/```sh\n([^]*?)```/g)].flatMap(match => match[1].trimEnd().split('\n'))
    assert.equal(commands.length, 9)
    for (const command of commands) {
      const words = command.split(' ').slice(1).map(word => /^(parts|refund\.yaml)/.test(word) ? join(folder, word) : word)
      assert.ok(execFileSync(process.execPath, words, { cwd: root, encoding: 'utf8' }).length, command)
    }
  } finally {
    rmSync(folder, { recursive: true })
  }
})
