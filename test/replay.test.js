import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { loadScenario } from '../src/scenario.js'
import { buildReplayOverride, materializeReplayOverride, replayFaultCount } from '../src/replay.js'

const scenarioFile = resolve('scenarios/headless-llm-retry.yaml')

test('insertion override preserves the recorded success after an injected retryable throw', async () => {
  const scenario = await loadScenario(scenarioFile)
  const override = await materializeReplayOverride(scenario, { source: scenarioFile })

  assert.ok(Array.isArray(override))
  assert.equal(override.length, 2)
  assert.deepEqual(override[0], {
    kind: 'throw',
    chunks: [],
    message: 'injected replay rate limit',
    code: 'RATE_LIMIT',
  })
  assert.equal(override[1].kind, 'chunks')
  assert.equal(override[1].chunks.at(-1).type, 'finish')
  assert.equal(replayFaultCount(override), 1)
})

test('patch mode emits the official positional sidecar shape', async () => {
  const scenario = await loadScenario(scenarioFile)
  const override = buildReplayOverride(scenario, { mode: 'patch' })
  assert.equal(override.patches[0].at, 0)
  assert.equal(override.patches[0].entry.kind, 'throw')
})
