import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

function cli(args) {
  return spawnSync(process.execPath, [resolve('src/cli.js'), ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  })
}

test('runs, renders, and aggregates evidence through the public CLI', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-rel-cli-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const reportFile = join(directory, 'report.json')
  const runHtmlFile = join(directory, 'run.html')
  const renderedHtmlFile = join(directory, 'rendered.html')
  const matrixFile = join(directory, 'matrix.json')
  const matrixHtmlFile = join(directory, 'matrix.html')
  const contractFile = join(directory, 'contracts.json')

  const run = cli([
    'run',
    'scenarios/tool-timeout.yaml',
    '--output', reportFile,
    '--html', runHtmlFile,
    '--harness-version', 'test-harness-lane',
  ])
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /PASS recover after first tool timeout/)
  const report = JSON.parse(await readFile(reportFile, 'utf8'))
  assert.equal(report.environment.harnessVersion, 'test-harness-lane')
  assert.equal(report.environment.harnessVersionSource, 'declared')
  assert.match(await readFile(runHtmlFile, 'utf8'), /Content-Security-Policy/)

  const render = cli(['html', reportFile, '--output', renderedHtmlFile])
  assert.equal(render.status, 0, render.stderr)
  assert.match(await readFile(renderedHtmlFile, 'utf8'), /Evidence timeline/)

  const matrix = cli([
    'matrix', reportFile,
    '--output', matrixFile,
    '--html', matrixHtmlFile,
    '--require-complete',
  ])
  assert.equal(matrix.status, 0, matrix.stderr)
  assert.match(matrix.stdout, /lanes=1 verified=1/)
  assert.equal(JSON.parse(await readFile(matrixFile, 'utf8')).status, 'passed')
  assert.match(await readFile(matrixHtmlFile, 'utf8'), /compatibility matrix/)

  const contracts = cli(['contracts', '--output', contractFile])
  assert.equal(contracts.status, 0, contracts.stderr)
  assert.match(contracts.stdout, /fingerprint=sha256:[a-f0-9]{64}/)
  assert.equal(JSON.parse(await readFile(contractFile, 'utf8')).contracts.report.version, 5)

  const verifyReport = cli(['verify', reportFile, '--kind', 'report'])
  assert.equal(verifyReport.status, 0, verifyReport.stderr)
  assert.match(verifyReport.stdout, /valid report contract: schemaVersion=5/)

  const verifyMatrix = cli(['verify', matrixFile])
  assert.equal(verifyMatrix.status, 0, verifyMatrix.stderr)
  assert.match(verifyMatrix.stdout, /valid matrix contract: matrixVersion=1/)
})

test('returns validation exit code 2 for an invalid JSON contract', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-rel-cli-contract-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const document = join(directory, 'bad-report.json')
  await writeFile(
    document,
    `${JSON.stringify({ schemaVersion: 4 })}\n`,
    'utf8',
  )

  const result = cli(['verify', document])
  assert.equal(result.status, 2)
  assert.match(result.stderr, /contract error: Invalid report contract/)
  assert.match(result.stderr, /schemaVersion must equal 5/)
})
