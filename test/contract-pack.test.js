import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { buildCompatibilityMatrix } from '../src/compatibility.js'
import {
  ADAPTER_CONFORMANCE_JSON_SCHEMA,
  CAPABILITY_IDS,
  CONTRACT_PACK,
  CONTRACT_KINDS,
  CORE_CONTRACT_KINDS,
  ContractValidationError,
  createContractPack,
  detectContractKind,
  validateContractDocument,
  validateMatrixContract,
  validateReportContract,
} from '../src/contract-pack.js'
import { runScenario } from '../src/runner.js'
import { loadScenarioSync } from '../src/scenario.js'
import { reportEnvironment } from '../src/version.js'
import * as publicApi from '../src/index.js'

test('exports adapter evidence contracts and JUnit helpers from the root API', () => {
  assert.equal(typeof publicApi.validateAdapterConformanceResult, 'function')
  assert.equal(typeof publicApi.validateAdapterManifest, 'function')
  assert.equal(typeof publicApi.runAdapterConformance, 'function')
  assert.equal(typeof publicApi.adapterConformanceToJUnit, 'function')
  assert.equal(typeof publicApi.writeAdapterConformanceJUnit, 'function')
  assert.equal(
    publicApi.ADAPTER_CONFORMANCE_JSON_SCHEMA.$id,
    'urn:dsh-reliability-lab:adapter-conformance:v1',
  )
})

test('exports a deterministic, detached, deeply immutable contract pack', () => {
  const first = createContractPack()
  const second = createContractPack()

  assert.deepEqual(first, second)
  assert.match(first.fingerprint.value, /^[a-f0-9]{64}$/)
  assert.deepEqual(
    Object.fromEntries(Object.entries(first.contracts).map(([kind, contract]) => [kind, contract.version])),
    { scenario: 1, report: 5, matrix: 1 },
  )
  assert.equal(first.contracts.report.schema.$id, 'urn:dsh-reliability-lab:report:v5')
  assert.equal(first.adapterProtocol.version, 2)
  assert.equal(first.adapterProtocol.manifest.version, 1)
  assert.equal(
    first.adapterProtocol.conformance.schema.$id,
    'urn:dsh-reliability-lab:adapter-conformance:v1',
  )
  assert.equal(first.adapterProtocol.conformance.executesAdapterCode, false)
  assert.equal(ADAPTER_CONFORMANCE_JSON_SCHEMA.$id, first.adapterProtocol.conformance.schema.$id)
  assert.deepEqual(CORE_CONTRACT_KINDS, ['scenario', 'report', 'matrix'])
  assert.deepEqual(CONTRACT_KINDS, [
    'scenario',
    'report',
    'matrix',
    'adapter-manifest',
    'adapter-conformance',
  ])
  assert.ok(CAPABILITY_IDS.includes('adapter-conformance'))
  assert.ok(CAPABILITY_IDS.includes('session-jsonl'))

  first.producer.version = 'mutated'
  first.contracts.scenario.schema.title = 'mutated'
  assert.notEqual(second.producer.version, 'mutated')
  assert.notEqual(CONTRACT_PACK.contracts.scenario.schema.title, 'mutated')
  assert.equal(Object.isFrozen(CONTRACT_PACK.contracts.report.schema.properties), true)
  assert.equal(Object.isFrozen(CONTRACT_PACK.adapterProtocol.conformance.schema.properties), true)
})

test('detects and validates real Scenario v1, Report v5, and Matrix v1 documents', async () => {
  const scenario = loadScenarioSync(resolve('scenarios/tool-timeout.yaml'))
  const report = await runScenario(scenario, { harnessVersion: 'contract-test-lane' })
  const matrix = buildCompatibilityMatrix([report], { generatedAt: '2026-08-25T00:00:00.000Z' })

  assert.equal(detectContractKind(scenario), 'scenario')
  assert.equal(validateContractDocument(scenario).kind, 'scenario')
  assert.equal(validateContractDocument(report).kind, 'report')
  assert.equal(validateContractDocument(matrix).kind, 'matrix')
  assert.deepEqual(validateReportContract(report), report)
  assert.deepEqual(validateMatrixContract(matrix), matrix)

  const runningAdapterReport = {
    schemaVersion: 5,
    source: 'example-community-adapter',
    status: 'running',
    generatedAt: '2026-08-25T00:00:00.000Z',
    environment: reportEnvironment('adapter-test-lane'),
    summary: {},
  }
  assert.equal(validateContractDocument(runningAdapterReport, 'report').document.status, 'running')
})

test('returns actionable contract issues for malformed or ambiguous documents', () => {
  assert.throws(
    () => detectContractKind({ version: 1, schemaVersion: 5 }, 'ambiguous.json'),
    (error) => error instanceof ContractValidationError &&
      error.source === 'ambiguous.json' &&
      error.issues.some((issue) => issue.includes('ambiguous discriminators')),
  )

  assert.throws(
    () => validateReportContract({ schemaVersion: 4, status: 'done' }, 'bad-report.json'),
    (error) => error instanceof ContractValidationError &&
      error.kind === 'report' &&
      error.issues.some((issue) => issue.includes('schemaVersion must equal 5')) &&
      error.issues.some((issue) => issue.includes('environment must be an object')),
  )

  assert.throws(
    () => validateMatrixContract({
      matrixVersion: 1,
      source: 'dsh-reliability-compatibility-matrix',
      generatedAt: '2026-08-25T00:00:00.000Z',
      status: 'passed',
      summary: {
        reports: 0,
        scenarios: 0,
        lanes: 0,
        verifiedLanes: 0,
        failedLanes: 0,
        partialLanes: 0,
        unattributedLanes: 0,
      },
      scenarios: ['retry'],
      lanes: [],
      evidence: [],
    }, 'bad-matrix.json'),
    (error) => error instanceof ContractValidationError &&
      error.issues.includes('summary.scenarios must equal scenarios.length'),
  )
})
