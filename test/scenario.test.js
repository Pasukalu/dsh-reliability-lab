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
    harnessVersion: ' 0.1.0-rc.5 ',
    faults: [{ target: 'tool', tool: 'bash', effect: { type: 'throw' } }],
  }))

  assert.equal(scenario.seed, 1)
  assert.equal(scenario.harnessVersion, '0.1.0-rc.5')
  assert.equal(scenario.faults[0].occurrence, 1)
  assert.equal(scenario.faults[0].id, 'fault-1')
})

test('rejects an empty Harness evidence label', () => {
  assert.throws(
    () => parseScenario(JSON.stringify({
      version: 1,
      name: 'empty version label',
      harnessVersion: '  ',
      faults: [{ target: 'tool', tool: 'bash', effect: { type: 'throw' } }],
    })),
    (error) => error instanceof ScenarioValidationError && /harnessVersion must be a non-empty string/.test(error.message),
  )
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

test('normalizes a read-only session audit with side-effect rules', () => {
  const scenario = parseScenario(JSON.stringify({
    version: 1,
    name: 'audit sessions',
    audit: { sessionRoot: './sessions' },
    sideEffects: [{ id: 'publish', tool: 'release_publish', keyPaths: ['/release/id'] }],
    assertions: [
      { type: 'session.graph.valid', equals: true },
      { type: 'sideEffect.atMostOnce', effect: 'publish', equals: true },
    ],
  }))

  assert.deepEqual(scenario.faults, [])
  assert.equal(scenario.sideEffects[0].source, 'all')
  assert.equal(scenario.assertions[1].effect, 'publish')
})

test('rejects unknown side-effect assertion ids and invalid JSON Pointers', () => {
  assert.throws(
    () => parseScenario(JSON.stringify({
      version: 1,
      name: 'bad ledger',
      audit: { sessionRoot: './sessions' },
      sideEffects: [{ id: 'publish', tool: 'release_publish', keyPaths: ['releaseId'] }],
      assertions: [{ type: 'sideEffect.executionCount', effect: 'missing', equals: 1 }],
    })),
    (error) => {
      assert.ok(error instanceof ScenarioValidationError)
      assert.match(error.message, /JSON Pointer beginning with/)
      assert.match(error.message, /unknown side-effect rule/)
      return true
    },
  )
})

test('reports a malformed sideEffects container as a validation error', () => {
  assert.throws(
    () => parseScenario(JSON.stringify({
      version: 1,
      name: 'malformed ledger config',
      audit: { sessionRoot: './sessions' },
      sideEffects: { id: 'publish' },
      assertions: [{ type: 'sideEffect.atMostOnce', effect: 'publish', equals: true }],
    })),
    (error) => error instanceof ScenarioValidationError && /sideEffects must be a non-empty array/.test(error.message),
  )
})

test('rejects mutually exclusive audit and runtime modes', () => {
  assert.throws(
    () => parseScenario(JSON.stringify({
      version: 1,
      name: 'ambiguous execution',
      audit: { sessionRoot: './sessions' },
      runtime: { mode: 'headless', task: 'run' },
      faults: [{ target: 'tool', tool: 'noop', effect: { type: 'throw' } }],
    })),
    (error) => error instanceof ScenarioValidationError && /mutually exclusive execution modes/.test(error.message),
  )
})
