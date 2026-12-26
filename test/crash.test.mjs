import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, existsSync, readFileSync, unlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { begin, transition } from '../tools/recovery.mjs'
import { beginJoin, joinTransition, beginPublication, publicationTransition } from '../tools/recovery-boundaries.mjs'

function crash(t, model, state, event, boundary) {
  const dir = mkdtempSync(join(tmpdir(), 'sops-restart-'))
  const file = join(dir, 'run.db')
  t.after(() => {
    for (const suffix of ['', '-journal', '.sent']) if (existsSync(file + suffix)) unlinkSync(file + suffix)
    rmdirSync(dir)
  })
  const seed = new DatabaseSync(file)
  try {
    seed.exec('CREATE TABLE run (version INTEGER, snapshot TEXT)')
    seed.prepare('INSERT INTO run VALUES (?,?)').run(state.version, JSON.stringify(state))
  } finally { seed.close() }
  const worker = fileURLToPath(new URL('../tools/crash-worker.mjs', import.meta.url))
  const child = spawnSync(process.execPath, [worker, file, model, boundary, JSON.stringify(event)],
    { encoding: 'utf8', timeout: 15000, windowsHide: true })
  assert.equal(child.status, { beforeCommit: 41, afterCommit: 42, afterSend: 43 }[boundary], child.stderr)
  const reopened = new DatabaseSync(file)
  try {
    const { version, snapshot } = reopened.prepare('SELECT * FROM run').get()
    const recovered = JSON.parse(snapshot)
    assert.equal(version, recovered.version)
    return { recovered, sent: existsSync(file + '.sent') ? readFileSync(file + '.sent','utf8').trim().split('\n').map(s => JSON.parse(s)) : [] }
  } finally { reopened.close() }
}

for (const boundary of ['beforeCommit','afterCommit','afterSend']) {
  test('write crash ' + boundary, t => {
    const initial = begin('run','save')
    const event = { execution: 'run', effect: 'save', kind: 'claim', delivery: 'first' }
    const { recovered, sent } = crash(t, 'write', initial, event, boundary)
    assert.equal(sent.length, boundary === 'afterSend' ? 1 : 0)
    if (boundary === 'beforeCommit') {
      assert.deepEqual(recovered, initial)
      assert.equal(transition(recovered, event).effects.length, 1)
    } else {
      assert.equal(recovered.phase, 'claimed')
      assert.throws(() => transition(recovered, event), /NOT_PENDING/)
      const uncertain = transition(recovered, { ...event, attempt: 1, kind: 'unknown' })
      assert.equal(uncertain.state.phase, 'uncertain')
      assert.deepEqual(uncertain.effects, [])
    }
  })
}

for (const boundary of ['beforeCommit','afterCommit']) {
  test('final join arrival crash ' + boundary, t => {
    const event = { execution: 'run', join: 'group', kind: 'arrive', key: 'b', receipt: 'second' }
    const prior = joinTransition(beginJoin('run','group',['a','b']),
      { ...event, key: 'a', receipt: 'first' }).state
    const { recovered } = crash(t, 'join', prior, event, boundary)
    assert.equal(Boolean(recovered.continuation), boundary === 'afterCommit')
    const replay = joinTransition(recovered, event)
    assert.deepEqual(replay, joinTransition(prior, event))
    assert.equal(replay.state.continuation.phase, 'pending')
  })

  test('publication crash ' + boundary, t => {
    const previous = { revision: 1, digest: '0'.repeat(64) }
    const initial = beginPublication('run','report',previous)
    const common = { execution: 'run', artifact: 'report' }
    const staged = publicationTransition(initial, { ...common, kind: 'stage', revision: 2, bytes: Buffer.from('new') }).state
    const approval = { ...common, candidate: staged.candidate, approval: 'verified' }
    const ready = publicationTransition(staged, { ...approval, kind: 'approve', actor: 'owner' }).state
    const event = { ...approval, kind: 'publish', bytes: 'new' }
    const { recovered } = crash(t, 'publish', ready, event, boundary)
    const next = publicationTransition(ready, { ...event, bytes: Buffer.from('new') }).state
    assert.deepEqual(recovered, boundary === 'beforeCommit' ? ready : next)
    assert.equal(recovered.published.revision, boundary === 'beforeCommit' ? 1 : 2)
  })
}
