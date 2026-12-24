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
  const adapterManifestFile = join(directory, 'adapter-manifest.json')
  const conformanceFile = join(directory, 'adapter-conformance.json')
  const conformanceJunitFile = join(directory, 'adapter-conformance.xml')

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
  const contractPack = JSON.parse(await readFile(contractFile, 'utf8'))
  assert.equal(contractPack.contracts.report.version, 5)

  await writeFile(adapterManifestFile, `${JSON.stringify({
    manifestVersion: 1,
    protocolVersion: contractPack.adapterProtocol.version,
    adapter: { name: '@example/cli-adapter', version: '0.1.0' },
    contractPack: {
      version: contractPack.contractPackVersion,
      fingerprint: contractPack.fingerprint,
    },
    capabilities: ['tool-faults'],
    fixtures: [{
      id: 'report',
      path: 'report.json',
      kind: 'report',
      direction: 'consumes',
      capabilities: ['tool-faults'],
      expectedStatus: 'passed',
    }],
  }, null, 2)}\n`, 'utf8')
  const conformance = cli([
    'conformance', adapterManifestFile,
    '--output', conformanceFile,
    '--junit', conformanceJunitFile,
  ])
  assert.equal(conformance.status, 0, conformance.stderr)
  assert.match(conformance.stdout, /PASS @example\/cli-adapter@0\.1\.0 checks=4\/4 fixtures=1\/1/)
  assert.match(conformance.stdout, /junit=.*adapter-conformance\.xml/)
  assert.equal(JSON.parse(await readFile(conformanceFile, 'utf8')).status, 'passed')
  assert.match(await readFile(conformanceJunitFile, 'utf8'), /tests="4" failures="0"/)

  const verifyManifest = cli(['verify', adapterManifestFile])
  assert.equal(verifyManifest.status, 0, verifyManifest.stderr)
  assert.match(verifyManifest.stdout, /valid adapter-manifest contract: manifestVersion=1/)

  const verifyConformance = cli(['verify', conformanceFile])
  assert.equal(verifyConformance.status, 0, verifyConformance.stderr)
  assert.match(verifyConformance.stdout, /valid adapter-conformance contract: conformanceVersion=1/)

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

test('returns validation exit code 2 for an unsafe adapter manifest', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-rel-cli-adapter-invalid-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const manifestFile = join(directory, 'adapter-manifest.json')
  await writeFile(manifestFile, `${JSON.stringify({
    manifestVersion: 1,
    protocolVersion: 2,
    adapter: { name: 'unsafe-adapter', version: '0.1.0' },
    contractPack: { version: 1, fingerprint: { algorithm: 'sha256', value: '0'.repeat(64) } },
    capabilities: ['assertions'],
    fixtures: [{
      id: 'escape',
      path: '../report.json',
      kind: 'report',
      direction: 'consumes',
      capabilities: ['assertions'],
    }],
  })}\n`, 'utf8')

  const result = cli(['conformance', manifestFile])
  assert.equal(result.status, 2)
  assert.match(result.stderr, /contract error: Invalid adapter-manifest contract/)
  assert.match(result.stderr, /confined relative file path/)
})

test('matrix can gate on named scenarios even when an entire artifact was not supplied', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-rel-cli-coverage-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const input = join(directory, 'report.json')
  const output = join(directory, 'matrix.json')
  const html = join(directory, 'matrix.html')
  const run = cli(['run', 'scenarios/tool-timeout.yaml', '--output', input, '--harness-version', 'rc5'])
  assert.equal(run.status, 0, run.stderr)
  const name = JSON.parse(await readFile(input, 'utf8')).scenario.name
  const args = ['matrix', input, '--output', output, '--expect-scenario', name]
  const complete = cli([...args, '--require-complete'])
  assert.equal(complete.status, 0, complete.stderr)
  const partial = cli([...args, '--expect-scenario', 'crash recovery', '--html', html, '--require-complete'])
  assert.equal(partial.status, 1, partial.stderr)
  const matrix = JSON.parse(await readFile(output, 'utf8'))
  assert.equal(matrix.status, 'incomplete')
  assert.deepEqual(matrix.scenarios, ['crash recovery', name])
  assert.equal(matrix.lanes[0].cells[0].status, 'missing')
  assert.match(await readFile(html, 'utf8'), /crash recovery/)
  assert.equal(cli(['verify', output]).status, 0)
  assert.equal(cli([...args, '--expect-scenario', 'crash recovery']).status, 0)
  const missingValue = cli([...args, '--expect-scenario', '--require-complete'])
  assert.equal(missingValue.status, 3)
  assert.match(missingValue.stderr, /expect-scenario/)
})

test('rejects colliding evidence destinations without changing files', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-rel-cli-paths-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const output = join(directory, 'run.json')
  const html = join(directory, 'matrix.html')
  const scenario = 'scenarios/tool-timeout.yaml'
  const run = cli(['run', scenario, '--output', output, '--harness-version', 'rc5'])
  assert.equal(run.status, 0, run.stderr)
  const original = await readFile(output, 'utf8')

  const assertConflict = (args) => {
    const result = cli(args)
    assert.equal(result.status, 3, result.stderr)
    assert.match(result.stderr, /same path/)
  }
  assertConflict(['run', scenario, '--output', output, '--junit', directory + '/./run.json'])
  assert.equal(await readFile(output, 'utf8'), original)
  assertConflict(['matrix', output, '--output', output, '--html', html])
  assertConflict(['matrix', output, '--output', html, '--html', output])
  assertConflict(['html', output, '--output', output])
  assert.equal(await readFile(output, 'utf8'), original)
  await assert.rejects(readFile(html), { code: 'ENOENT' })
  assertConflict(['conformance', 'examples/adapter/adapter-manifest.json', '--output', html, '--junit', html])
  await assert.rejects(readFile(html), { code: 'ENOENT' })

  const copy = join(directory, 'scenario.yaml')
  const yaml = await readFile(scenario, 'utf8')
  await writeFile(copy, yaml)
  assertConflict(['run', copy, '--output', copy])
  assertConflict(['replay-override', copy, '--output', copy])
  assert.equal(await readFile(copy, 'utf8'), yaml)
  const session = join(directory, 'session.jsonl')
  const log = await readFile('scenarios/fixtures/nested-sessions/root/session.jsonl', 'utf8')
  await writeFile(session, log)
  assertConflict(['inspect-session', session, '--output', session])
  assert.equal(await readFile(session, 'utf8'), log)
  if (process.platform === 'win32') {
    assertConflict(['matrix', output, '--output', join(directory, 'RUN.JSON')])
  }

  const ignoreJson = cli(['run', scenario, '--no-write', '--output', html, '--html', html])
  assert.equal(ignoreJson.status, 0, ignoreJson.stderr)
  assert.match(await readFile(html, 'utf8'), /Evidence timeline/)
})
