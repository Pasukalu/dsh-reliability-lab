import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { loadScenario } from '../src/scenario.js'
import { runScenario } from '../src/runner.js'

test('audits a nested session tree and its side-effect ledger without launching DSH', async () => {
  const scenarioFile = resolve('scenarios/session-graph-idempotency.yaml')
  const scenario = await loadScenario(scenarioFile)
  const report = await runScenario(scenario, { source: scenarioFile })

  assert.equal(report.source, 'session-audit')
  assert.equal(report.status, 'passed')
  assert.equal(report.schemaVersion, 5)
  assert.equal(report.summary.sessions, 3)
  assert.equal(report.summary.subagents, 2)
  assert.equal(report.summary.graphValid, true)
  assert.equal(report.summary.sideEffectExecutions, 2)
  assert.equal(report.sessions.eventTimeline.length, report.summary.events)
  assert.ok(report.sessions.eventTimeline.every((event, index) => event.index === index))
  assert.equal(report.sessions.sideEffects.byId['release-publish'].summary.atMostOnce, true)
  assert.equal(report.infrastructureErrors.length, 0)
})
