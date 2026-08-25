import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseScenario } from '../src/scenario.js'
import { ScenarioValidationError } from '../src/contracts.js'

test('parses the block-style YAML Scenario v1 example', async () => {
  const text = await readFile(resolve('scenarios/tool-timeout.yaml'), 'utf8')
  const scenario = parseScenario(text, 'tool-timeout.yaml')

  assert.equal(scenario.version, 1)
  assert.equal(scenario.faults[0].effect.type, 'timeout')
  assert.equal(scenario.fixture.calls.length, 2)
  assert.equal(scenario.fixture.calls[0].arguments.path, 'result.txt')
  assert.equal(scenario.assertions[1].equals, 2)
})

test('accepts JSON because JSON is a YAML subset', () => {
  const scenario = parseScenario(JSON.stringify({
    version: 1,
    name: 'json scenario',
    faults: [{ target: 'tool', tool: 'bash', effect: { type: 'throw' } }],
  }))

  assert.equal(scenario.seed, 1)
  assert.equal(scenario.faults[0].occurrence, 1)
  assert.equal(scenario.faults[0].id, 'fault-1')
})

test('reports all important validation errors together', () => {
  assert.throws(
    () => parseScenario('version: 2\nname: ""\nfaults: []'),
    (error) => {
      assert.ok(error instanceof ScenarioValidationError)
      assert.match(error.message, /version must equal 1/)
      assert.match(error.message, /name must be a non-empty string/)
      assert.match(error.message, /faults must contain at least one fault rule/)
      return true
    },
  )
})

test('normalizes the Headless and Replay defaults for LLM faults', () => {
  const scenario = parseScenario(JSON.stringify({
    version: 1,
    name: 'llm hang',
    faults: [{ target: 'llm', effect: { type: 'hang' } }],
    runtime: { mode: 'headless', task: 'wait' },
    replay: { fixture: './session.jsonl' },
  }))

  assert.equal(scenario.runtime.command, 'dsh')
  assert.equal(scenario.runtime.profile, 'headless')
  assert.equal(scenario.runtime.permissionMode, 'workspace-write')
  assert.equal(scenario.replay.mode, 'insert')
  assert.equal(scenario.replay.provider, 'deepseek-official')
})

test('rejects duplicate LLM call slots and unsafe hang marker paths', () => {
  assert.throws(
    () => parseScenario(JSON.stringify({
      version: 1,
      name: 'unsafe replay',
      faults: [
        { target: 'llm', occurrence: 1, effect: { type: 'hang', readyFile: '../outside' } },
        { target: 'llm', occurrence: 1, effect: { type: 'throw' } },
      ],
    })),
    (error) => {
      assert.ok(error instanceof ScenarioValidationError)
      assert.match(error.message, /safe relative path/)
      assert.match(error.message, /duplicates LLM occurrence 1/)
      return true
    },
  )
})

test('normalizes crash-recovery bounds and selects the first hang fault', () => {
  const scenario = parseScenario(JSON.stringify({
    version: 1,
    name: 'cold recovery',
    faults: [{ id: 'hang-one', target: 'llm', effect: { type: 'hang' } }],
    runtime: { mode: 'crash-recovery', task: 'crash now' },
    replay: { fixture: './session.jsonl' },
  }))

  assert.equal(scenario.runtime.crashFaultId, 'hang-one')
  assert.equal(scenario.runtime.crashDelayMs, 250)
  assert.equal(scenario.runtime.recoveryTimeoutMs, 30000)
})

test('rejects crash-recovery without a selected hang fault', () => {
  assert.throws(
    () => parseScenario(JSON.stringify({
      version: 1,
      name: 'wrong crash fault',
      faults: [{ id: 'throw-one', target: 'llm', effect: { type: 'throw' } }],
      runtime: { mode: 'crash-recovery', task: 'crash now', crashFaultId: 'throw-one' },
      replay: { fixture: './session.jsonl' },
    })),
    (error) => error instanceof ScenarioValidationError && /requires at least one LLM hang fault/.test(error.message),
  )
})
