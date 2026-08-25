import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../src/plugin.js'

function pluginScenario(tool = 'bash') {
  return {
    version: 1,
    name: 'plugin test',
    faults: [{ target: 'tool', tool, effect: { type: 'timeout', durationMs: 0 } }],
  }
}

test('is inert unless explicitly enabled', () => {
  let registrations = 0
  apply({ on: () => { registrations += 1 } }, {})
  assert.equal(registrations, 0)
})

test('registers a tools/execute wrapper in enabled test mode', async () => {
  const listeners = new Map()
  const ctx = { on: (event, listener) => listeners.set(event, listener) }
  apply(ctx, { enabled: true, scenario: pluginScenario(), allowTools: ['bash'] })

  const listener = listeners.get('tools/execute')
  assert.equal(typeof listener, 'function')
  const result = await listener(
    { name: 'bash', signal: new AbortController().signal },
    async () => ({ content: [], isError: false }),
  )
  assert.equal(result.isError, true)
})

test('rejects wildcard injection unless separately authorized', () => {
  const ctx = { on: () => {} }
  assert.throws(
    () => apply(ctx, { enabled: true, scenario: pluginScenario('*') }),
    /allowWildcard/,
  )
})
