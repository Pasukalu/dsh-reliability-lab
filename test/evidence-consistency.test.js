import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { buildCompatibilityMatrix } from '../src/compatibility.js'
import { validateMatrixContract, validateReportContract } from '../src/contract-pack.js'

function report({ scenario = 'first', version = 'rc-fixture', status = 'passed' } = {}) {
  return {
    schemaVersion: 5,
    source: 'offline-fixture',
    scenario: { name: scenario },
    status,
    environment: {
      producer: 'dsh-reliability-lab',
      producerVersion: '0.7.0-alpha.0',
      harnessVersion: version,
      harnessVersionSource: 'declared',
      nodeVersion: '24.0.0',
      platform: 'linux',
      arch: 'x64',
    },
    summary: { assertions: 1, failedAssertions: status === 'failed' ? 1 : 0, infrastructureErrors: 0 },
    assertions: [{ passed: status !== 'failed' }],
    infrastructureErrors: [],
  }
}

function validMatrix() {
  return buildCompatibilityMatrix([
    report({ scenario: 'first' }),
    report({ scenario: 'second' }),
    report({ scenario: 'first', version: 'rc-other' }),
    report({ scenario: 'second', version: 'rc-other' }),
  ], { generatedAt: '2026-08-25T00:00:00.000Z' })
}

test('rejects any passed report with explicit failed assertions or infrastructure failures', () => {
  for (const change of [
    (r) => { r.assertions[0].passed = false },
    (r) => { r.summary.failedAssertions = 1 },
    (r) => { r.assertions[0].passed = false; r.summary.failedAssertions = 1 },
    (r) => { r.infrastructureErrors.push({ message: 'synthetic failure' }) },
    (r) => { r.summary.infrastructureErrors = 1 },
    (r) => {
      r.infrastructureErrors.push({ message: 'synthetic failure' })
      r.summary.infrastructureErrors = 1
    },
  ]) {
    const input = report()
    change(input)
    assert.throws(() => validateReportContract(input), /failedAssertions|infrastructureErrors|assertions|passed/)
    assert.throws(() => buildCompatibilityMatrix([input]), /failedAssertions|infrastructureErrors|assertions|passed/)
  }
  const failed = report({ status: 'failed' })
  assert.equal(validateReportContract(failed).status, 'failed')
  assert.equal(buildCompatibilityMatrix([failed]).status, 'failed')
})

test('rejects invalid counts and explicit summary/detail disagreement independently of outcome', () => {
  for (const change of [
    (r) => { r.summary.failedAssertions = -1 },
    (r) => { r.summary.infrastructureErrors = null },
    (r) => { r.summary.assertions = 0 },
    (r) => { r.assertions[0].passed = 'false' },
    (r) => { r.summary.failedAssertions = 0 }, // actual failed assertion
    (r) => { r.infrastructureErrors = 'not an array' },
    (r) => { r.assertions[0] = null },
  ]) {
    const input = report({ status: 'failed' })
    change(input)
    assert.throws(() => validateReportContract(input), /summary|assertions|infrastructureErrors/)
    assert.throws(() => buildCompatibilityMatrix([input]), /summary|assertions|infrastructureErrors/)
  }
})

test('retains failed, running, missing and unattributed evidence rather than inferring success', () => {
  const running = report()
  running.status = 'running'
  assert.equal(validateReportContract(running).status, 'running')
  assert.equal(buildCompatibilityMatrix([running]).status, 'failed')

  // An older envelope lacking these optional details is still ingestible.
  const legacy = { schemaVersion: 4, source: 'offline-fixture', status: 'passed',
    scenario: { name: 'older evidence' } }
  assert.equal(buildCompatibilityMatrix([legacy]).status, 'incomplete')

  const inputs = [
    report({ scenario: 'first', status: 'failed' }),
    report({ scenario: 'first', status: 'passed' }),
    report({ scenario: 'second', version: 'rc-partial' }),
    { ...report({ scenario: 'first', version: 'unknown' }),
      environment: { ...report().environment, harnessVersion: 'unknown', harnessVersionSource: 'unknown' } },
    { ...report({ scenario: 'second', version: 'unknown' }),
      environment: { ...report().environment, harnessVersion: 'unknown', harnessVersionSource: 'unknown' } },
  ]
  const matrix = buildCompatibilityMatrix(inputs)
  assert.deepEqual(validateMatrixContract(matrix), matrix)
  assert.deepEqual(new Set(matrix.lanes.map((lane) => lane.status)),
    new Set(['failed', 'partial', 'unattributed']))
})

test('verify rejects lane and cell outcomes contradicted by their canonical evidence', () => {
  for (const mutate of [
    (m) => { m.lanes[0].cells[0].status = 'failed' },
    (m) => { m.evidence[0].status = 'failed' },
    (m) => {
      m.evidence[0].status = 'failed'
      m.lanes[0].cells[0].evidence[0].status = 'failed'
      m.lanes[0].cells[0].status = 'failed'
    },
    (m) => { m.evidence[0].failedAssertions = 1 },
    (m) => { m.evidence[0].infrastructureErrors = 1 },
    (m) => { m.lanes[0].cells[0].reportCount = 0 },
    (m) => { m.lanes[0].cells[0].evidence[0].index = 1 },
    (m) => { m.lanes[0].cells[0].evidence = [] },
    (m) => { m.lanes[0].cells.pop() },
    (m) => { m.lanes[0].cells[1].scenario = m.lanes[0].cells[0].scenario },
    (m) => { m.evidence[0].harnessVersionSource = 'unknown' },
    (m) => { m.evidence[0].producer = 'other-producer' },
    (m) => { m.evidence[0].index = m.evidence[1].index },
    (m) => { m.evidence[0].harnessVersion = 'unused-lane' },
  ]) {
    const matrix = validMatrix()
    mutate(matrix)
    assert.throws(() => validateMatrixContract(matrix), /lane|cell|evidence|summary|passed/i)
  }
})

test('verify rejects an empty matrix claiming passing coverage', () => {
  const matrix = validMatrix()
  matrix.evidence = []
  matrix.scenarios = []
  matrix.lanes = []
  matrix.summary = { reports: 0, scenarios: 0, lanes: 0,
    verifiedLanes: 0, failedLanes: 0, partialLanes: 0, unattributedLanes: 0 }
  assert.throws(() => validateMatrixContract(matrix), /evidence|empty|lane/)
})

test('CLI verify and matrix fail closed on contradictory synthetic reports', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-consistency-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const cli = (...args) => spawnSync(process.execPath, [resolve('src/cli.js'), ...args], {
    encoding: 'utf8', cwd: process.cwd(),
  })
  const bad = report()
  bad.assertions[0].passed = false
  bad.summary.failedAssertions = 1
  bad.infrastructureErrors.push({ message: 'synthetic failure' })
  bad.summary.infrastructureErrors = 1
  const input = join(dir, 'input.json')
  const output = join(dir, 'matrix.json')
  await writeFile(input, JSON.stringify(bad))
  const verify = cli('verify', input)
  assert.equal(verify.status, 2, verify.stdout + verify.stderr)
  const aggregate = cli('matrix', input, '--output', output, '--require-complete')
  assert.notEqual(aggregate.status, 0, aggregate.stdout + aggregate.stderr)
  await assert.rejects(readFile(output), { code: 'ENOENT' })

  const matrix = validMatrix()
  matrix.lanes[0].cells[0].status = 'failed'
  await writeFile(output, JSON.stringify(matrix))
  const verifyMatrix = cli('verify', output)
  assert.equal(verifyMatrix.status, 2, verifyMatrix.stdout + verifyMatrix.stderr)
})

test('accepts reordered valid matrix projections and forward-compatible extension fields', () => {
  const reports = [
    report({ scenario: 'first' }),
    report({ scenario: 'first' }),
    report({ scenario: 'second' }),
    report({ scenario: 'first', version: 'rc-other' }),
    report({ scenario: 'second', version: 'rc-other' }),
  ]
  const matrix = buildCompatibilityMatrix(reports)
  matrix.evidence.reverse()
  matrix.scenarios.reverse()
  matrix.lanes.reverse()
  for (const lane of matrix.lanes) {
    lane.cells.reverse()
    lane.capabilities.reverse()
    lane.adapterExtension = 'preserved'
    for (const cell of lane.cells) {
      cell.evidence.reverse()
      cell.sources.reverse()
    }
  }
  matrix.adapterExtension = { note: 'preserved' }
  assert.deepEqual(validateMatrixContract(matrix), matrix)
})

test('derives optional failure counts from supplied detail without inventing omitted evidence', () => {
  const failed = report({ status: 'failed' })
  delete failed.summary.failedAssertions
  delete failed.summary.infrastructureErrors
  failed.infrastructureErrors.push({ message: 'synthetic infrastructure error' })
  const matrix = buildCompatibilityMatrix([failed])
  assert.equal(matrix.evidence[0].failedAssertions, 1)
  assert.equal(matrix.evidence[0].infrastructureErrors, 1)
  assert.deepEqual(validateMatrixContract(matrix), matrix)

  const envelope = report()
  delete envelope.summary.failedAssertions
  delete envelope.summary.infrastructureErrors
  delete envelope.summary.assertions
  delete envelope.assertions
  delete envelope.infrastructureErrors
  const summaryOnly = buildCompatibilityMatrix([envelope])
  assert.equal(summaryOnly.evidence[0].failedAssertions, null)
  assert.equal(summaryOnly.evidence[0].infrastructureErrors, null)
  assert.deepEqual(validateMatrixContract(summaryOnly), summaryOnly)
})
