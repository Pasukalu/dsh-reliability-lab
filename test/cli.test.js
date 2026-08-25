import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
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
})
