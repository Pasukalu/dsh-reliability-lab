import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseScenario } from '../src/scenario.js'
import { runScenario } from '../src/runner.js'

test('runs the timeout fixture and produces a passing evidence report', async () => {
  const text = await readFile(resolve('scenarios/tool-timeout.yaml'), 'utf8')
  const report = await runScenario(parseScenario(text), { harnessVersion: 'fixture-lane' })

  assert.equal(report.status, 'passed')
  assert.equal(report.schemaVersion, 5)
  assert.equal(report.environment.producerVersion, '0.5.0-alpha.0')
  assert.equal(report.environment.harnessVersion, 'fixture-lane')
  assert.equal(report.environment.harnessVersionSource, 'declared')
  assert.deepEqual(report.summary, {
    calls: 2,
    injectedFaults: 1,
    errorResults: 1,
    assertions: 3,
    failedAssertions: 0,
  })
  assert.equal(report.faults[0].faultId, 'first-write-timeout')
  assert.ok(report.timeline.every((event, index) => event.sequence === index + 1))
})

test('returns a failed report instead of hiding assertion failures', async () => {
  const report = await runScenario({
    version: 1,
    name: 'intentional assertion failure',
    faults: [{ target: 'tool', tool: 'bash', effect: { type: 'throw' } }],
    fixture: { calls: [{ tool: 'bash' }] },
    assertions: [{ type: 'result.errorCount', count: 0 }],
  })

  assert.equal(report.status, 'failed')
  assert.equal(report.summary.failedAssertions, 1)
  assert.match(report.assertions[0].message, /received 1/)
})
