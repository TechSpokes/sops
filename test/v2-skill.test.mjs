// An agent finds the skill, and what the skill says about the tools is true.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse, stringify } from 'yaml'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = file => readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n')
const skill = read('skills/sops-describe/SKILL.md')
const start = read('skills/sops-describe/assets/start.yaml')
const inFolder = use => {
  const folder = mkdtempSync(join(tmpdir(), 'sops-skill-'))
  try {
    return use(folder)
  } finally {
    rmSync(folder, { recursive: true })
  }
}
const check = document => inFolder(folder => {
  writeFileSync(join(folder, 'sops.yaml'), stringify(document))
  return spawnSync(process.execPath, ['tools/v2/check.mjs', join(folder, 'sops.yaml')], { cwd: root, encoding: 'utf8' })
})

test('every place where an agent looks leads to the same skill', () => {
  const frontmatter = text => text.split('---\n')[1]
  const { name, description, ...rest } = parse(frontmatter(skill))
  assert.equal(name, 'sops-describe')
  assert.ok(description.length <= 1024, `${description.length} characters`)
  assert.deepEqual(rest, {})
  for (const folder of ['.claude', '.agents']) {
    const pointer = read(`${folder}/skills/sops-describe/SKILL.md`)
    assert.equal(frontmatter(pointer), frontmatter(skill), folder)
    assert.match(pointer, /Read `skills\/sops-describe\/SKILL\.md`/)
  }
})

test('the commands of the skill run on its document', () => inFolder(folder => {
  writeFileSync(join(folder, 'sops.yaml'), start)
  const commands = [...skill.matchAll(/node (tools\/v2\/[^\n`]+)/g)].map(match => match[1])
  assert.equal(commands.length, 6)
  for (const command of commands) {
    const words = command.split(' > ')[0].split(' ').map(word => /^(sops\.yaml|whole\.yaml|parts)/.test(word) ? join(folder, word) : word)
    assert.ok(execFileSync(process.execPath, words, { cwd: root, encoding: 'utf8' }).length, command)
  }
  const parts = spawnSync(process.execPath, ['tools/v2/check.mjs', join(folder, 'parts/sops.yaml')], { cwd: root, encoding: 'utf8' })
  assert.equal(parts.status, 0, parts.stdout)
}))

test('the reminder of the skill fits into its document', () => {
  const document = parse(start)
  const [, block] = skill.match(/```yaml\n([^]*?)```/)
  Object.assign(document.units[0].procedures[0].steps, parse(block))
  const { status, stdout } = check(document)
  assert.equal(status, 0, stdout)
  assert.match(stdout, /0 invalid, 0 error, 0 to look at/)
})

test('the document to start from has no finding, and the named mistakes have one', () => {
  const passes = check(parse(start))
  assert.equal(passes.status, 0)
  assert.match(passes.stdout, /0 invalid, 0 error, 0 to look at/)

  const mistake = change => {
    const document = parse(start)
    change(document.units[0], document)
    const { status, stdout } = check(document)
    assert.equal(status, 1, stdout)
    return stdout
  }
  assert.match(mistake(desk => { desk.procedures[0].steps = Object.values(desk.procedures[0].steps) }), /must be object/)
  assert.match(mistake(desk => { delete desk.procedures[0].steps.error }), /MISSING_STEP/)
  assert.match(mistake(desk => { delete desk.depends }), /NOT_DECLARED|CROSS_BOUNDARY/)
  assert.match(mistake((desk, office) => { office.units.pop(); office.wiring.pop() }), /CROSS_BOUNDARY/)
})
