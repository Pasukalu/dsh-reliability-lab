import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCompatibilityMatrix } from '../src/compatibility.js'

function report({
  harnessVersion,
  harnessVersionSource = 'declared',
  scenario,
  status = 'passed',
  nodeVersion = '22.14.0',
}) {
  return {
    schemaVersion: 5,
    source: 'dsh-headless',
    scenario: { name: scenario },
    status,
    environment: {
      producer: 'dsh-reliability-lab',
      producerVersion: '0.6.0-alpha.0',
      harnessVersion,
      harnessVersionSource,
      nodeVersion,
      platform: 'linux',
      arch: 'x64',
    },
    summary: { failedAssertions: status === 'passed' ? 0 : 1, infrastructureErrors: 0 },
    sessions: { graph: {}, sideEffects: { ruleCount: 1 } },
    assertions: [{ passed: status === 'passed' }],
  }
}

test('keeps untested version/scenario cells explicitly missing', () => {
  const matrix = buildCompatibilityMatrix([
    report({ harnessVersion: '0.1.0-rc.5', scenario: 'retry', status: 'passed' }),
    report({ harnessVersion: '0.1.0-rc.5', scenario: 'recovery', status: 'failed' }),
    report({ harnessVersion: '0.1.0-rc.6', scenario: 'retry', status: 'passed' }),
    report({ harnessVersion: 'unknown', harnessVersionSource: 'unknown', scenario: 'retry' }),
    report({ harnessVersion: 'unknown', harnessVersionSource: 'unknown', scenario: 'recovery' }),
  ], {
    generatedAt: '2026-08-25T00:00:00.000Z',
    reportFiles: ['rc5-retry.json', 'rc5-recovery.json', 'rc6-retry.json', 'unknown-retry.json', 'unknown-recovery.json'],
  })

  assert.equal(matrix.status, 'failed')
  assert.deepEqual(matrix.scenarios, ['recovery', 'retry'])
  assert.deepEqual(matrix.summary, {
    reports: 5,
    scenarios: 2,
    lanes: 3,
    verifiedLanes: 0,
    failedLanes: 1,
    partialLanes: 1,
    unattributedLanes: 1,
  })
  const rc6 = matrix.lanes.find((lane) => lane.harnessVersion === '0.1.0-rc.6')
  assert.equal(rc6.status, 'partial')
  assert.equal(rc6.verified, false)
  assert.equal(rc6.cells.find((cell) => cell.scenario === 'recovery').status, 'missing')
  assert.equal(rc6.cells.find((cell) => cell.scenario === 'recovery').reportCount, 0)
  const unknown = matrix.lanes.find((lane) => lane.harnessVersion === 'unknown')
  assert.equal(unknown.status, 'unattributed')
  assert.equal(unknown.verified, false)
  assert.deepEqual(unknown.attributionIssues, ['harness-version', 'harness-version-source'])
})

test('verifies only a fully covered, attributed, all-passing lane', () => {
  const matrix = buildCompatibilityMatrix([
    report({ harnessVersion: '0.1.0-rc.5', scenario: 'recovery' }),
    report({ harnessVersion: '0.1.0-rc.5', scenario: 'retry' }),
  ], { generatedAt: '2026-08-25T00:00:00.000Z' })

  assert.equal(matrix.status, 'passed')
  assert.equal(matrix.summary.verifiedLanes, 1)
  assert.equal(matrix.lanes[0].status, 'passed')
  assert.equal(matrix.lanes[0].verified, true)
  assert.deepEqual(matrix.lanes[0].harnessVersionSources, ['declared'])

  const noProvenance = buildCompatibilityMatrix([
    report({ harnessVersion: '0.1.0-rc.5', harnessVersionSource: 'unknown', scenario: 'recovery' }),
    report({ harnessVersion: '0.1.0-rc.5', harnessVersionSource: 'unknown', scenario: 'retry' }),
  ])
  assert.equal(noProvenance.status, 'incomplete')
  assert.equal(noProvenance.lanes[0].status, 'unattributed')
  assert.equal(noProvenance.lanes[0].verified, false)
  assert.deepEqual(noProvenance.lanes[0].attributionIssues, ['harness-version-source'])
})

test('marks contradictory evidence mixed and validates source-file cardinality', () => {
  const reports = [
    report({ harnessVersion: '0.1.0-rc.5', scenario: 'retry' }),
    report({ harnessVersion: '0.1.0-rc.5', scenario: 'retry', status: 'failed' }),
  ]
  const matrix = buildCompatibilityMatrix(reports)
  assert.equal(matrix.lanes[0].cells[0].status, 'mixed')
  assert.equal(matrix.lanes[0].status, 'failed')
  assert.throws(
    () => buildCompatibilityMatrix(reports, { reportFiles: ['one.json'] }),
    /one entry for each report/,
  )
  assert.throws(
    () => buildCompatibilityMatrix(reports, { reportFiles: ['one.json', '  '] }),
    /non-empty strings/,
  )
})

test('reports globally absent expected scenarios without inventing evidence', () => {
  const reports = [
    report({ harnessVersion: 'rc1', scenario: 'retry' }),
    report({ harnessVersion: 'rc2', scenario: 'audit' }),
  ]
  const matrix = buildCompatibilityMatrix(reports, {
    expectedScenarios: [' recover ', 'retry', 'recover'],
  })
  assert.deepEqual(matrix.scenarios, ['audit', 'recover', 'retry'])
  assert.equal(matrix.status, 'incomplete')
  assert.equal(matrix.summary.partialLanes, 2)
  assert.equal(matrix.summary.reports, 2)
  for (const lane of matrix.lanes) {
    assert.deepEqual(lane.cells.find((cell) => cell.scenario === 'recover'), {
      scenario: 'recover', status: 'missing', reportCount: 0,
      sources: [], capabilities: [], evidence: [],
    })
  }
  for (const invalid of ['retry', [' '], [null]]) {
    assert.throws(() => buildCompatibilityMatrix(reports, { expectedScenarios: invalid }), /expectedScenarios/)
  }
})

test('does not certify an unidentified Node, platform or architecture', () => {
  for (const [key, value, issue] of [
    ['nodeVersion', '  ', 'node-version'],
    ['platform', undefined, 'platform'],
    ['arch', 'unknown', 'arch'],
  ]) {
    const input = report({ harnessVersion: 'rc1', scenario: 'retry' })
    input.environment[key] = value
    const { lanes: [lane], status } = buildCompatibilityMatrix([input])
    assert.equal(status, 'incomplete')
    assert.equal(lane.status, 'unattributed')
    assert.equal(lane.verified, false)
    assert.deepEqual(lane.attributionIssues, [issue])
  }
})
