// Test-only subprocess. Exit without closing SQLite to exercise transaction recovery.
import { DatabaseSync } from 'node:sqlite'
import { appendFileSync } from 'node:fs'
import { transition } from './recovery.mjs'
import { joinTransition, publicationTransition } from './recovery-boundaries.mjs'

const [file, model, boundary, json] = process.argv.slice(2)
const event = JSON.parse(json)
if (model === 'publish') event.bytes = Buffer.from(event.bytes)
const reduce = { write: transition, join: joinTransition, publish: publicationTransition }[model]
const db = new DatabaseSync(file)
db.exec('PRAGMA synchronous=FULL; BEGIN IMMEDIATE')
const { version, snapshot } = db.prepare('SELECT * FROM run').get()
const { state, effects } = reduce(JSON.parse(snapshot), event)
const result = db.prepare('UPDATE run SET version=?, snapshot=? WHERE version=?')
  .run(state.version, JSON.stringify(state), version)
if (result.changes !== 1) throw Error('CONFLICT')
if (boundary === 'beforeCommit') process.exit(41)
db.exec('COMMIT')
if (boundary === 'afterCommit') process.exit(42)
for (const effect of effects) appendFileSync(file + '.sent', JSON.stringify(effect) + '\n')
process.exit(43)
