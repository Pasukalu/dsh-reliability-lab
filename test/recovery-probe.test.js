import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, recoverPersistedSessions } from '../src/recovery-probe.js'

function inspection(id = 'session-one') {
  return {
    meta: { id },
    events: [
      { type: 'turn/start', seq: 0, data: { turn: 1 } },
      { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'interrupted' } } },
    ],
  }
}

test('recovery probe lists and cold-loads every persisted session before requesting exit', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-rel-probe-test-'))
  const loaded = []
  let loaderAwaited = false
  let resolveExit
  const exited = new Promise((resolve) => { resolveExit = resolve })
  const services = {
    loader: { await: async () => { loaderAwaited = true } },
    sessionPersistence: {
      list: async () => [{ id: 'session-two' }, { id: 'session-one' }],
      load: async (id) => {
        loaded.push(id)
        return inspection(id)
      },
    },
    appExit: (code) => resolveExit(code),
  }
  const ctx = { get: (key) => services[key] }
  const reportFile = join(root, 'recovery.json')

  apply(ctx, { reportRoot: root, reportPath: reportFile, requireSessions: true })
  const code = await exited
  const report = JSON.parse(await readFile(reportFile, 'utf8'))

  assert.equal(code, 0)
  assert.equal(loaderAwaited, true)
  assert.deepEqual(loaded, ['session-one', 'session-two'])
  assert.equal(report.status, 'passed')
  assert.equal(report.summary.loaded, 2)
  assert.equal(report.summary.interruptedTurns, 2)
})

test('recovery operation fails closed when no durable session exists', async () => {
  const services = {
    loader: { await: async () => {} },
    sessionPersistence: { list: async () => [], load: async () => inspection() },
  }
  await assert.rejects(
    () => recoverPersistedSessions({ get: (key) => services[key] }, { requireSessions: true }),
    /found no materialized sessions/,
  )
})
