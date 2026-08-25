import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { loadScenario } from '../src/scenario.js'
import { runHeadlessScenario } from '../src/headless-runner.js'
import { parseYamlLite } from '../src/yaml-lite.js'

test('orchestrates an isolated headless process and audits its durable session', async () => {
  const scenarioFile = resolve('scenarios/headless-llm-retry.yaml')
  const scenario = await loadScenario(scenarioFile)
  scenario.runtime.command = process.execPath
  scenario.runtime.commandArgs = [resolve('test-support/fake-dsh.mjs')]
  delete scenario.runtime.homeTemplate
  const runRoot = await mkdtemp(join(tmpdir(), 'dsh-rel-headless-test-'))

  const report = await runHeadlessScenario(scenario, { source: scenarioFile, runRoot })

  assert.equal(report.status, 'passed')
  assert.equal(report.process.exitCode, 0)
  assert.match(report.process.stdout, /fake headless answer/)
  assert.equal(report.sessions.count, 1)
  assert.equal(report.sessions.sequenceContiguous, true)
  assert.equal(report.summary.replayFaults, 1)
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
