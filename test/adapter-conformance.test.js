import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  AdapterManifestValidationError,
  runAdapterConformance,
  validateAdapterConformanceResult,
  validateAdapterManifest,
} from '../src/adapter-conformance.js'
import {
  ADAPTER_PROTOCOL_VERSION,
  CONTRACT_PACK,
  CONTRACT_PACK_VERSION,
  ContractValidationError,
  detectContractKind,
  validateContractDocument,
} from '../src/contract-pack.js'
import { adapterConformanceToJUnit } from '../src/report.js'
import { runScenario } from '../src/runner.js'
import { loadScenarioSync } from '../src/scenario.js'

function manifest(overrides = {}) {
  return {
    manifestVersion: 1,
    protocolVersion: ADAPTER_PROTOCOL_VERSION,
    adapter: { name: '@example/reliability-adapter', version: '1.2.3' },
    contractPack: {
      version: CONTRACT_PACK_VERSION,
      fingerprint: structuredClone(CONTRACT_PACK.fingerprint),
    },
    capabilities: ['assertions', 'tool-faults'],
    fixtures: [{
      id: 'offline-report',
      path: 'fixtures/report.json',
      kind: 'report',
      direction: 'consumes',
      capabilities: ['assertions', 'tool-faults'],
      expectedStatus: 'passed',
    }],
    ...overrides,
  }
}

async function writeReportFixture(root) {
  const target = join(root, 'fixtures', 'report.json')
  await mkdir(dirname(target), { recursive: true })
  const scenario = loadScenarioSync(resolve('scenarios/tool-timeout.yaml'))
  const report = await runScenario(scenario, { harnessVersion: 'adapter-conformance-test' })
  await writeFile(target, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  return target
}

test('validates a static adapter manifest and its confined contract fixtures', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-rel-adapter-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeReportFixture(directory)
  const manifestFile = join(directory, 'adapter-manifest.json')
  const input = manifest()
  await writeFile(manifestFile, `${JSON.stringify(input, null, 2)}\n`, 'utf8')

  const validated = validateAdapterManifest(input, manifestFile)
  validated.adapter.name = 'mutated'
  assert.equal(input.adapter.name, '@example/reliability-adapter')
  assert.equal(detectContractKind(input), 'adapter-manifest')
  assert.equal(validateContractDocument(input).kind, 'adapter-manifest')

  const result = await runAdapterConformance(input, {
    source: manifestFile,
    generatedAt: '2026-08-25T00:00:00.000Z',
  })
  assert.equal(result.status, 'passed')
  assert.deepEqual(result.summary, {
    checks: 4,
    passedChecks: 4,
    failedChecks: 0,
    fixtures: 1,
    passedFixtures: 1,
    failedFixtures: 0,
    capabilities: 2,
  })
  assert.equal(result.protocol.runnerVersion, ADAPTER_PROTOCOL_VERSION)
  assert.equal(result.contractPack.runner.fingerprint.value, CONTRACT_PACK.fingerprint.value)
  assert.equal(result.evidence[0].path, 'fixtures/report.json')
  assert.equal(Object.hasOwn(result.evidence[0], 'document'), false)
  assert.equal(detectContractKind(result), 'adapter-conformance')
  assert.equal(validateContractDocument(result).kind, 'adapter-conformance')
  assert.deepEqual(validateAdapterConformanceResult(result), result)
  assert.equal(CONTRACT_PACK.adapterProtocol.conformance.executesAdapterCode, false)
})

test('rejects tampered conformance evidence with actionable cross-field issues', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-rel-conformance-tamper-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeReportFixture(directory)
  const result = await runAdapterConformance(manifest(), {
    source: join(directory, 'adapter-manifest.json'),
    generatedAt: '2026-08-25T00:00:00.000Z',
  })
  const cases = [
    {
      mutate: (candidate) => { candidate.summary.checks += 1 },
      issue: 'summary.checks must equal 4',
    },
    {
      mutate: (candidate) => { candidate.status = 'failed' },
      issue: 'status must equal "passed" for its checks',
    },
    {
      mutate: (candidate) => { candidate.generatedAt = '2026' },
      issue: 'generatedAt must be an ISO date-time',
    },
    {
      mutate: (candidate) => { candidate.summary.extension = 'not-a-count' },
      issue: 'summary.extension must be a non-negative integer',
    },
    {
      mutate: (candidate) => {
        candidate.checks = candidate.checks.filter((item) => item.id !== 'fixture.offline-report')
      },
      issue: 'checks must contain "fixture.offline-report"',
    },
    {
      mutate: (candidate) => { candidate.evidence[0].issues.push('injected issue') },
      issue: 'evidence[0].issues must be empty when status is "passed"',
    },
    {
      mutate: (candidate) => { candidate.evidence[0].path = '..\\outside.json' },
      issue: 'evidence[0].path must be a confined relative file path',
    },
    {
      mutate: (candidate) => { candidate.protocol.declaredVersion += 1 },
      issue: 'check "protocol.version" status must equal "failed" for its binding',
    },
    {
      mutate: (candidate) => {
        candidate.checks.push({ id: 'fixture.ghost', status: 'passed', message: 'orphan check' })
        candidate.summary.checks += 1
        candidate.summary.passedChecks += 1
      },
      issue: 'evidence must contain an item for check "fixture.ghost"',
    },
  ]

  for (const item of cases) {
    const candidate = structuredClone(result)
    item.mutate(candidate)
    assert.throws(
      () => validateAdapterConformanceResult(candidate, 'tampered.json'),
      (error) => error instanceof ContractValidationError && error.issues.includes(item.issue),
    )
  }
})

test('reports protocol, fingerprint, and expected-status mismatches as conformance failures', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-rel-adapter-mismatch-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeReportFixture(directory)
  const input = manifest({
    protocolVersion: ADAPTER_PROTOCOL_VERSION + 1,
    contractPack: {
      version: CONTRACT_PACK_VERSION,
      fingerprint: { algorithm: 'sha256', value: '0'.repeat(64) },
    },
    fixtures: [{
      id: 'offline-report',
      path: 'fixtures/report.json',
      kind: 'report',
      direction: 'produces',
      capabilities: ['assertions', 'tool-faults'],
      expectedStatus: 'failed',
    }],
  })

  const result = await runAdapterConformance(input, {
    source: join(directory, 'adapter-manifest.json'),
  })
  assert.equal(result.status, 'failed')
  assert.equal(result.summary.failedChecks, 3)
  assert.equal(result.checks.find((item) => item.id === 'protocol.version').status, 'failed')
  assert.equal(result.checks.find((item) => item.id === 'contract-pack.fingerprint').status, 'failed')
  assert.match(result.evidence[0].issues[0], /expected status "failed", received "passed"/)
  const firstFailure = result.checks.find((item) => item.status === 'failed')
  firstFailure.message = 'declared <value> & "runner" mismatch'
  const xml = adapterConformanceToJUnit(validateAdapterConformanceResult(result))
  assert.match(xml, /tests="4" failures="3"/)
  assert.match(xml, /declared &lt;value&gt; &amp; &quot;runner&quot; mismatch/)
  assert.match(xml, /name="contractPackRunnerFingerprint" value="[a-f0-9]{64}"/)
  assert.doesNotMatch(xml, /declared <value>/)
})

test('rejects unsafe, ambiguous, and capability-incomplete manifests before reading files', () => {
  assert.throws(
    () => validateAdapterManifest(manifest({
      capabilities: ['assertions', 'session-audit'],
      fixtures: [{
        id: 'escape',
        path: '../outside.json',
        kind: 'report',
        direction: 'consumes',
        capabilities: ['assertions'],
      }],
    }), 'unsafe-manifest.json'),
    (error) => error instanceof AdapterManifestValidationError &&
      error.issues.some((issue) => issue.includes('confined relative file path')) &&
      error.issues.some((issue) => issue.includes('session-audit') && issue.includes('not covered')),
  )

  assert.throws(
    () => validateAdapterManifest(manifest({ capabilities: ['assertions', 'assertions'] })),
    (error) => error instanceof AdapterManifestValidationError &&
      error.issues.some((issue) => issue.includes('duplicates "assertions"')),
  )

  assert.throws(
    () => validateAdapterManifest(manifest({
      fixtures: [{
        ...manifest().fixtures[0],
        path: 'fixtures\\report.json',
      }],
    })),
    (error) => error instanceof AdapterManifestValidationError &&
      error.issues.some((issue) => issue.includes('confined relative file path')),
  )

  assert.throws(
    () => validateAdapterManifest(manifest({ adapter: { name: 'bad\nname', version: '1.0.0' } })),
    (error) => error instanceof AdapterManifestValidationError &&
      error.issues.includes('adapter.name must be a stable package-style identifier'),
  )
})

test('contains malformed or oversized fixture failures without copying fixture payloads', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-rel-adapter-bad-fixture-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const target = join(directory, 'fixtures', 'report.json')
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, '{"secret":"must-not-appear"}', 'utf8')

  const result = await runAdapterConformance(manifest(), {
    source: join(directory, 'adapter-manifest.json'),
    maxFixtureBytes: 8,
  })
  assert.equal(result.status, 'failed')
  assert.match(result.evidence[0].issues[0], /exceeds the 8-byte input limit/)
  assert.doesNotMatch(JSON.stringify(result), /must-not-appear/)
  assert.equal(await readFile(target, 'utf8'), '{"secret":"must-not-appear"}')
})

test('redacts malformed fixture text and rejects real-path escape through a symlink', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-rel-adapter-confined-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const fixtureDirectory = join(directory, 'fixtures')
  await mkdir(fixtureDirectory, { recursive: true })
  const target = join(fixtureDirectory, 'report.json')
  await writeFile(target, '{"private":"do-not-copy", nope}', 'utf8')

  const malformed = await runAdapterConformance(manifest(), {
    source: join(directory, 'adapter-manifest.json'),
  })
  assert.equal(malformed.status, 'failed')
  assert.deepEqual(malformed.evidence[0].issues, ['fixture is not valid JSON'])
  assert.doesNotMatch(JSON.stringify(malformed), /do-not-copy/)

  const outside = join(dirname(directory), `${directory.split(/[/\\]/).at(-1)}-outside.json`)
  t.after(() => rm(outside, { force: true }))
  await writeFile(outside, '{}', 'utf8')
  await rm(target)
  try {
    await symlink(outside, target, 'file')
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOSYS'].includes(error?.code)) {
      t.skip('file symlinks are unavailable on this platform')
      return
    }
    throw error
  }

  const escaped = await runAdapterConformance(manifest(), {
    source: join(directory, 'adapter-manifest.json'),
  })
  assert.equal(escaped.status, 'failed')
  assert.match(escaped.evidence[0].issues[0], /outside the adapter manifest directory/)
})

test('ships a passing, fingerprint-pinned adapter example', async () => {
  const manifestFile = resolve('examples/adapter/adapter-manifest.json')
  const input = JSON.parse(await readFile(manifestFile, 'utf8'))
  const result = await runAdapterConformance(input, {
    source: manifestFile,
    generatedAt: '2026-08-25T00:00:00.000Z',
  })
  assert.equal(result.status, 'passed')
  assert.equal(result.adapter.name, '@example/dsh-rel-adapter')
})
