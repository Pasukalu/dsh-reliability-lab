import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { loadScenario } from '../src/scenario.js'
import { runCrashRecoveryScenario, runHeadlessScenario } from '../src/headless-runner.js'
import { parseYamlLite } from '../src/yaml-lite.js'

test('orchestrates an isolated headless process and audits its durable session', async () => {
  const scenarioFile = resolve('scenarios/headless-llm-retry.yaml')
  const scenario = await loadScenario(scenarioFile)
  scenario.runtime.command = process.execPath
  scenario.runtime.commandArgs = [resolve('test-support/fake-dsh.mjs')]
  scenario.runtime.env.DSH_REL_HARNESS_VERSION = 'runtime-env-must-not-override'
  delete scenario.runtime.homeTemplate
  scenario.sideEffects = [{ id: 'publish', tool: 'release_publish', source: 'all', keyPaths: ['/releaseId'] }]
  scenario.assertions.push(
    { type: 'sideEffect.executionCount', effect: 'publish', equals: 0 },
    { type: 'sideEffect.atMostOnce', effect: 'publish', equals: true },
  )
  const runRoot = await mkdtemp(join(tmpdir(), 'dsh-rel-headless-test-'))

  const report = await runHeadlessScenario(scenario, {
    source: scenarioFile,
    runRoot,
    harnessVersion: 'fake-harness-rc',
  })

  assert.equal(report.status, 'passed')
  assert.equal(report.process.exitCode, 0)
  assert.equal(report.environment.harnessVersion, 'fake-harness-rc')
  assert.equal(report.environment.harnessVersionSource, 'declared')
  assert.match(report.process.stdout, /fake headless answer/)
  assert.equal(report.sessions.count, 1)
  assert.equal(report.sessions.sequenceContiguous, true)
  assert.equal(report.summary.replayFaults, 1)
  assert.equal(report.sessions.graph.valid, true)
  assert.equal(report.sessions.sideEffects.byId.publish.summary.executionCount, 0)
  assert.equal(report.infrastructureErrors.length, 0)
  const patch = await readFile(report.artifacts.patchFile, 'utf8')
  assert.match(patch, /session-persistence-jsonl/)
  assert.match(patch, /@deepseek-ai\/dsh-llm-replay/)
  const rows = parseYamlLite(patch)
  assert.ok(rows.some((row) => row.id === 'session-persistence-jsonl'))
  assert.ok(rows.some((row) => row.insert?.[0]?.id === 'dsh-rel-llm-replay'))
  assert.deepEqual(report.process.args.slice(-1), [scenario.runtime.task])
})

test('bounds a stalled headless process and lets the scenario assert the termination', async () => {
  const runRoot = await mkdtemp(join(tmpdir(), 'dsh-rel-timeout-test-'))
  const scenario = {
    version: 1,
    name: 'bounded headless timeout',
    faults: [{ target: 'tool', tool: 'unused', effect: { type: 'throw' } }],
    runtime: {
      mode: 'headless',
      task: 'stall',
      command: process.execPath,
      commandArgs: [resolve('test-support/fake-dsh.mjs')],
      timeoutMs: 50,
      killGraceMs: 0,
      env: { FAKE_DSH_DELAY_MS: '1000' },
    },
    assertions: [
      { type: 'process.timedOut', equals: true },
      { type: 'process.exitCode', equals: null },
      { type: 'session.count', equals: 0 },
    ],
  }

  const report = await runHeadlessScenario(scenario, { runRoot })
  assert.equal(report.status, 'passed')
  assert.equal(report.process.timedOut, true)
  assert.equal(report.process.exitCode, null)
})

test('audits a hosted side effect without requiring a fault rule', async () => {
  const runRoot = await mkdtemp(join(tmpdir(), 'dsh-rel-side-effect-test-'))
  const scenario = {
    version: 1,
    name: 'hosted side-effect audit',
    runtime: {
      mode: 'headless',
      task: 'publish once',
      command: process.execPath,
      commandArgs: [resolve('test-support/fake-dsh.mjs')],
      env: { FAKE_DSH_PUBLISH: '1' },
    },
    sideEffects: [{ id: 'publish', tool: 'release_publish', keyPaths: ['/releaseId'] }],
    assertions: [
      { type: 'sideEffect.executionCount', effect: 'publish', equals: 1 },
      { type: 'sideEffect.succeededCount', effect: 'publish', equals: 1 },
      { type: 'sideEffect.atMostOnce', effect: 'publish', equals: true },
    ],
  }

  const report = await runHeadlessScenario(scenario, { runRoot })

  assert.equal(report.status, 'passed')
  assert.deepEqual(report.sessions.sideEffects.byId.publish.summary, {
    executionCount: 1,
    succeededCount: 1,
    failedCount: 0,
    unsettledCount: 0,
    uniqueKeyCount: 1,
    missingKeyCount: 0,
    invalidArgumentCount: 0,
    duplicateAttemptCount: 0,
    duplicateSuccessCount: 0,
    atMostOnce: true,
    successfulAtMostOnce: true,
  })
  assert.doesNotMatch(JSON.stringify(report), /fake-private|fake-release/)
})

test('kills at a replay marker and cold-recovers the interrupted turn on a second boot', async () => {
  const scenarioFile = resolve('scenarios/crash-recovery.yaml')
  const scenario = await loadScenario(scenarioFile)
  scenario.runtime.command = process.execPath
  scenario.runtime.commandArgs = [resolve('test-support/fake-dsh.mjs')]
  scenario.runtime.crashDelayMs = 10
  delete scenario.runtime.homeTemplate
  const runRoot = await mkdtemp(join(tmpdir(), 'dsh-rel-crash-recovery-test-'))

  const report = await runCrashRecoveryScenario(scenario, {
    source: scenarioFile,
    runRoot,
    harnessVersion: 'fake-harness-rc',
  })

  assert.equal(report.status, 'passed')
  assert.equal(report.crash.process.exitCode, null)
  assert.equal(report.crash.process.readyObserved, true)
  assert.equal(report.crash.process.terminationReason, 'ready-file')
  assert.equal(report.crash.sessions.openTurnCount, 1)
  assert.equal(report.recovery.process.exitCode, 0)
  assert.equal(report.recovery.report.summary.loaded, 1)
  assert.equal(report.recovery.report.environment.harnessVersion, 'fake-harness-rc')
  assert.equal(report.recovery.report.environment.harnessVersionSource, 'environment')
  assert.equal(report.sessions.openTurnCount, 0)
  assert.equal(report.sessions.interruptedTurnCount, 1)
  assert.equal(report.sessions.sequenceContiguous, true)
  assert.equal(report.infrastructureErrors.length, 0)
  const recoveryPatch = await readFile(report.artifacts.recoveryPatchFile, 'utf8')
  const rows = parseYamlLite(recoveryPatch)
  assert.equal(rows.find((row) => row.id === 'headless-runner')?.disabled, true)
  assert.equal(rows.find((row) => row.insert?.[0]?.id === 'dsh-rel-recovery-probe')?.insert[0].name,
    'dsh-reliability-lab/recovery-probe')
  assert.deepEqual(report.recovery.process.args.slice(-2), ['--patch', report.artifacts.recoveryPatchFile])
})
