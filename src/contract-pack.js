import { createHash } from 'node:crypto'
import {
  REPORT_VERSION,
  SCENARIO_VERSION,
  ScenarioValidationError,
  isPlainObject,
  validateScenario,
} from './contracts.js'
import { COMPATIBILITY_MATRIX_VERSION } from './compatibility.js'
import { PACKAGE_VERSION } from './version.js'

export const CONTRACT_PACK_VERSION = 1
export const ADAPTER_PROTOCOL_VERSION = 2
export const ADAPTER_MANIFEST_VERSION = 1
export const ADAPTER_CONFORMANCE_VERSION = 1

export const CONTRACT_KINDS = Object.freeze(['scenario', 'report', 'matrix'])
export const ADAPTER_DIRECTIONS = Object.freeze(['consumes', 'produces'])
export const REPORT_STATUSES = Object.freeze(['passed', 'failed', 'running'])
export const OFFICIAL_REPORT_SOURCES = Object.freeze([
  'offline-fixture',
  'dsh-plugin',
  'dsh-headless',
  'dsh-crash-recovery',
  'session-audit',
  'dsh-recovery-probe',
])
export const CAPABILITY_IDS = Object.freeze([
  'adapter-conformance',
  'assertions',
  'crash-recovery',
  'headless',
  'html-evidence',
  'infrastructure-audit',
  'llm-replay',
  'offline-fixture',
  'session-audit',
  'session-graph',
  'session-jsonl',
  'side-effects',
  'tool-faults',
])

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

const nonEmptyString = { type: 'string', minLength: 1 }
const nonNegativeInteger = { type: 'integer', minimum: 0 }
const comparison = {
  type: 'object',
  properties: {
    equals: { oneOf: [nonNegativeInteger, { type: 'boolean' }, { type: 'null' }] },
    min: nonNegativeInteger,
    max: nonNegativeInteger,
  },
}

const environmentSchema = {
  type: 'object',
  required: [
    'producer',
    'producerVersion',
    'harnessVersion',
    'harnessVersionSource',
    'nodeVersion',
    'platform',
    'arch',
  ],
  properties: {
    producer: nonEmptyString,
    producerVersion: nonEmptyString,
    harnessVersion: nonEmptyString,
    harnessVersionSource: { enum: ['declared', 'environment', 'unknown'] },
    nodeVersion: nonEmptyString,
    platform: nonEmptyString,
    arch: nonEmptyString,
  },
  additionalProperties: true,
}

const toolFaultSchema = {
  type: 'object',
  required: ['target', 'tool', 'effect'],
  properties: {
    id: nonEmptyString,
    target: { const: 'tool' },
    tool: nonEmptyString,
    occurrence: { type: 'integer', minimum: 1 },
    effect: {
      oneOf: [
        {
          type: 'object',
          required: ['type'],
          properties: {
            type: { const: 'timeout' },
            durationMs: { type: 'integer', minimum: 0, maximum: 30_000 },
            message: nonEmptyString,
          },
          additionalProperties: true,
        },
        {
          type: 'object',
          required: ['type'],
          properties: { type: { const: 'throw' }, message: nonEmptyString },
          additionalProperties: true,
        },
      ],
    },
  },
  additionalProperties: true,
}

const llmFaultSchema = {
  type: 'object',
  required: ['target', 'effect'],
  properties: {
    id: nonEmptyString,
    target: { const: 'llm' },
    occurrence: { type: 'integer', minimum: 1 },
    effect: {
      oneOf: [
        {
          type: 'object',
          required: ['type'],
          properties: {
            type: { const: 'throw' },
            message: nonEmptyString,
            code: nonEmptyString,
            chunks: { type: 'array', items: { type: 'object' } },
          },
          additionalProperties: true,
        },
        {
          type: 'object',
          required: ['type'],
          properties: { type: { const: 'hang' }, readyFile: nonEmptyString },
          additionalProperties: true,
        },
      ],
    },
  },
  additionalProperties: true,
}

export const SCENARIO_JSON_SCHEMA = deepFreeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: `urn:dsh-reliability-lab:scenario:v${SCENARIO_VERSION}`,
  title: `dsh-reliability-lab Scenario v${SCENARIO_VERSION}`,
  description: 'Portable deterministic fault, runtime, audit, and assertion input.',
  type: 'object',
  required: ['version', 'name'],
  properties: {
    version: { const: SCENARIO_VERSION },
    name: nonEmptyString,
    seed: nonNegativeInteger,
    harnessVersion: nonEmptyString,
    faults: { type: 'array', items: { oneOf: [toolFaultSchema, llmFaultSchema] } },
    fixture: {
      type: 'object',
      required: ['calls'],
      properties: {
        calls: {
          type: 'array',
          items: {
            type: 'object',
            required: ['tool'],
            properties: { tool: nonEmptyString },
            additionalProperties: true,
          },
        },
      },
      additionalProperties: true,
    },
    runtime: {
      type: 'object',
      required: ['mode', 'task'],
      properties: {
        mode: { enum: ['headless', 'crash-recovery'] },
        task: nonEmptyString,
        command: nonEmptyString,
        profile: nonEmptyString,
        commandArgs: { type: 'array', items: { type: 'string' } },
        launcherArgs: { type: 'array', items: { type: 'string' } },
        timeoutMs: { type: 'integer', minimum: 10, maximum: 600_000 },
        recoveryTimeoutMs: { type: 'integer', minimum: 10, maximum: 600_000 },
        permissionMode: { enum: ['read-only', 'workspace-write'] },
        env: { type: 'object', additionalProperties: { type: 'string' } },
      },
      additionalProperties: true,
    },
    replay: {
      type: 'object',
      required: ['fixture'],
      properties: {
        fixture: nonEmptyString,
        mode: { enum: ['insert', 'patch'] },
        provider: nonEmptyString,
        model: nonEmptyString,
        paceMs: { type: 'integer', minimum: 0, maximum: 30_000 },
      },
      additionalProperties: true,
    },
    audit: {
      type: 'object',
      required: ['sessionRoot'],
      properties: { sessionRoot: nonEmptyString },
      additionalProperties: true,
    },
    sideEffects: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['id', 'tool'],
        properties: {
          id: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._-]*$' },
          tool: nonEmptyString,
          source: { enum: ['native', 'code', 'all'] },
          keyPaths: { type: 'array', items: { type: 'string', pattern: '^/' } },
        },
        additionalProperties: true,
      },
    },
    assertions: {
      type: 'array',
      items: {
        ...comparison,
        required: ['type'],
        properties: { ...comparison.properties, type: nonEmptyString },
        additionalProperties: true,
      },
    },
  },
  additionalProperties: true,
  $comment: 'Cross-field invariants and default normalization are enforced by validateScenario().',
})

export const REPORT_JSON_SCHEMA = deepFreeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: `urn:dsh-reliability-lab:report:v${REPORT_VERSION}`,
  title: `dsh-reliability-lab Evidence Report v${REPORT_VERSION}`,
  description: 'Forward-compatible evidence envelope shared by every producer and adapter.',
  type: 'object',
  required: ['schemaVersion', 'source', 'status', 'environment', 'summary'],
  properties: {
    schemaVersion: { const: REPORT_VERSION },
    source: nonEmptyString,
    status: { enum: REPORT_STATUSES },
    scenario: {
      type: 'object',
      required: ['name'],
      properties: {
        name: nonEmptyString,
        version: { type: 'integer', minimum: 1 },
        seed: nonNegativeInteger,
      },
      additionalProperties: true,
    },
    environment: environmentSchema,
    summary: { type: 'object' },
    assertions: { type: 'array', items: { type: 'object' } },
    infrastructureErrors: { type: 'array', items: { type: 'object' } },
    startedAt: { type: 'string', format: 'date-time' },
    finishedAt: { type: 'string', format: 'date-time' },
    generatedAt: { type: 'string', format: 'date-time' },
    durationMs: { type: 'number', minimum: 0 },
  },
  additionalProperties: true,
})

export const MATRIX_JSON_SCHEMA = deepFreeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: `urn:dsh-reliability-lab:compatibility-matrix:v${COMPATIBILITY_MATRIX_VERSION}`,
  title: `dsh-reliability-lab Compatibility Matrix v${COMPATIBILITY_MATRIX_VERSION}`,
  type: 'object',
  required: ['matrixVersion', 'source', 'status', 'summary', 'scenarios', 'lanes', 'evidence'],
  properties: {
    matrixVersion: { const: COMPATIBILITY_MATRIX_VERSION },
    source: { const: 'dsh-reliability-compatibility-matrix' },
    status: { enum: ['passed', 'failed', 'incomplete'] },
    generatedAt: { type: 'string', format: 'date-time' },
    summary: {
      type: 'object',
      required: [
        'reports',
        'scenarios',
        'lanes',
        'verifiedLanes',
        'failedLanes',
        'partialLanes',
        'unattributedLanes',
      ],
      additionalProperties: nonNegativeInteger,
    },
    scenarios: { type: 'array', items: nonEmptyString },
    lanes: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'status', 'verified', 'cells'],
        properties: {
          id: nonEmptyString,
          status: { enum: ['passed', 'failed', 'partial', 'unattributed'] },
          verified: { type: 'boolean' },
          cells: { type: 'array', items: { type: 'object' } },
        },
        additionalProperties: true,
      },
    },
    evidence: { type: 'array', items: { type: 'object' } },
  },
  additionalProperties: true,
})

export const ADAPTER_MANIFEST_JSON_SCHEMA = deepFreeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: `urn:dsh-reliability-lab:adapter-manifest:v${ADAPTER_MANIFEST_VERSION}`,
  title: `dsh-reliability-lab Adapter Manifest v${ADAPTER_MANIFEST_VERSION}`,
  description: 'Static adapter identity, protocol binding, capabilities, and contract fixtures.',
  type: 'object',
  required: [
    'manifestVersion',
    'protocolVersion',
    'adapter',
    'contractPack',
    'capabilities',
    'fixtures',
  ],
  properties: {
    manifestVersion: { const: ADAPTER_MANIFEST_VERSION },
    protocolVersion: { type: 'integer', minimum: 1 },
    adapter: {
      type: 'object',
      required: ['name', 'version'],
      properties: {
        name: {
          type: 'string',
          pattern: '^(?:@[A-Za-z0-9][A-Za-z0-9._-]*/)?[A-Za-z0-9][A-Za-z0-9._-]*$',
        },
        version: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9.+_-]*$' },
      },
      additionalProperties: true,
    },
    contractPack: {
      type: 'object',
      required: ['version', 'fingerprint'],
      properties: {
        version: { type: 'integer', minimum: 1 },
        fingerprint: {
          type: 'object',
          required: ['algorithm', 'value'],
          properties: {
            algorithm: { const: 'sha256' },
            value: { type: 'string', pattern: '^[a-f0-9]{64}$' },
          },
          additionalProperties: false,
        },
      },
      additionalProperties: true,
    },
    capabilities: {
      type: 'array',
      minItems: 1,
      uniqueItems: true,
      items: { enum: CAPABILITY_IDS },
    },
    fixtures: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['id', 'path', 'kind', 'direction', 'capabilities'],
        properties: {
          id: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._-]*$' },
          path: nonEmptyString,
          kind: { enum: CONTRACT_KINDS },
          direction: { enum: ADAPTER_DIRECTIONS },
          capabilities: {
            type: 'array',
            minItems: 1,
            uniqueItems: true,
            items: { enum: CAPABILITY_IDS },
          },
          expectedStatus: {
            enum: [...REPORT_STATUSES, 'incomplete'],
          },
        },
        additionalProperties: true,
      },
    },
  },
  additionalProperties: true,
  $comment: 'Path confinement, capability coverage, and kind-specific status rules are runtime checks.',
})

export class ContractValidationError extends Error {
  constructor(kind, issues, source = 'document') {
    super(`Invalid ${kind} contract ${source}:\n${issues.map((issue) => `- ${issue}`).join('\n')}`)
    this.name = 'ContractValidationError'
    this.kind = kind
    this.source = source
    this.issues = issues
  }
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== ''
}

function validDate(value) {
  return nonEmpty(value) && !Number.isNaN(Date.parse(value))
}

function validateEnvironment(environment, issues) {
  if (!isPlainObject(environment)) {
    issues.push('environment must be an object')
    return
  }
  for (const key of ['producer', 'producerVersion', 'harnessVersion', 'nodeVersion', 'platform', 'arch']) {
    if (!nonEmpty(environment[key])) issues.push(`environment.${key} must be a non-empty string`)
  }
  if (!['declared', 'environment', 'unknown'].includes(environment.harnessVersionSource)) {
    issues.push('environment.harnessVersionSource must be "declared", "environment", or "unknown"')
  }
}

function throwIssues(kind, issues, source) {
  if (issues.length > 0) throw new ContractValidationError(kind, issues, source)
}

export function validateReportContract(input, source = 'document') {
  const issues = []
  if (!isPlainObject(input)) throw new ContractValidationError('report', ['root must be an object'], source)
  if (input.schemaVersion !== REPORT_VERSION) issues.push(`schemaVersion must equal ${REPORT_VERSION}`)
  if (!nonEmpty(input.source)) issues.push('source must be a non-empty string')
  if (!REPORT_STATUSES.includes(input.status)) {
    issues.push(`status must be ${REPORT_STATUSES.map((value) => JSON.stringify(value)).join(', ')}`)
  }
  validateEnvironment(input.environment, issues)
  if (!isPlainObject(input.summary)) issues.push('summary must be an object')
  if (input.scenario !== undefined) {
    if (!isPlainObject(input.scenario)) {
      issues.push('scenario must be an object when provided')
    } else {
      if (!nonEmpty(input.scenario.name)) issues.push('scenario.name must be a non-empty string')
      if (input.scenario.version !== undefined && !Number.isInteger(input.scenario.version)) {
        issues.push('scenario.version must be an integer when provided')
      }
    }
  }
  for (const key of ['assertions', 'infrastructureErrors']) {
    if (input[key] !== undefined && !Array.isArray(input[key])) issues.push(`${key} must be an array when provided`)
  }
  for (const key of ['startedAt', 'finishedAt', 'generatedAt']) {
    if (input[key] !== undefined && !validDate(input[key])) issues.push(`${key} must be an ISO date-time when provided`)
  }
  if (
    input.durationMs !== undefined &&
    (typeof input.durationMs !== 'number' || !Number.isFinite(input.durationMs) || input.durationMs < 0)
  ) {
    issues.push('durationMs must be a finite non-negative number when provided')
  }
  throwIssues('report', issues, source)
  return structuredClone(input)
}

function nonNegativeCount(value) {
  return Number.isInteger(value) && value >= 0
}

export function validateMatrixContract(input, source = 'document') {
  const issues = []
  if (!isPlainObject(input)) throw new ContractValidationError('matrix', ['root must be an object'], source)
  if (input.matrixVersion !== COMPATIBILITY_MATRIX_VERSION) {
    issues.push(`matrixVersion must equal ${COMPATIBILITY_MATRIX_VERSION}`)
  }
  if (input.source !== 'dsh-reliability-compatibility-matrix') {
    issues.push('source must equal "dsh-reliability-compatibility-matrix"')
  }
  if (!['passed', 'failed', 'incomplete'].includes(input.status)) {
    issues.push('status must be "passed", "failed", or "incomplete"')
  }
  const counts = [
    'reports',
    'scenarios',
    'lanes',
    'verifiedLanes',
    'failedLanes',
    'partialLanes',
    'unattributedLanes',
  ]
  if (!isPlainObject(input.summary)) {
    issues.push('summary must be an object')
  } else {
    for (const key of counts) {
      if (!nonNegativeCount(input.summary[key])) issues.push(`summary.${key} must be a non-negative integer`)
    }
  }
  const scenariosValid = Array.isArray(input.scenarios) && input.scenarios.every(nonEmpty)
  if (!scenariosValid) {
    issues.push('scenarios must be an array of non-empty strings')
  } else if (new Set(input.scenarios).size !== input.scenarios.length) {
    issues.push('scenarios must not contain duplicates')
  }
  const evidenceValid = Array.isArray(input.evidence)
  if (!evidenceValid) issues.push('evidence must be an array')
  if (input.generatedAt !== undefined && !validDate(input.generatedAt)) {
    issues.push('generatedAt must be an ISO date-time when provided')
  }
  const laneStatuses = { passed: 0, failed: 0, partial: 0, unattributed: 0 }
  const laneIds = new Set()
  if (!Array.isArray(input.lanes)) {
    issues.push('lanes must be an array')
  } else {
    input.lanes.forEach((lane, index) => {
      const path = `lanes[${index}]`
      if (!isPlainObject(lane)) {
        issues.push(`${path} must be an object`)
        return
      }
      if (!nonEmpty(lane.id)) {
        issues.push(`${path}.id must be a non-empty string`)
      } else if (laneIds.has(lane.id)) {
        issues.push(`${path}.id duplicates ${JSON.stringify(lane.id)}`)
      } else {
        laneIds.add(lane.id)
      }
      if (!['passed', 'failed', 'partial', 'unattributed'].includes(lane.status)) {
        issues.push(`${path}.status is not supported`)
      } else {
        laneStatuses[lane.status] += 1
      }
      if (typeof lane.verified !== 'boolean') issues.push(`${path}.verified must be a boolean`)
      if (typeof lane.verified === 'boolean' && lane.verified !== (lane.status === 'passed')) {
        issues.push(`${path}.verified must be true exactly when status is "passed"`)
      }
      if (!Array.isArray(lane.cells)) issues.push(`${path}.cells must be an array`)
    })
  }
  if (isPlainObject(input.summary)) {
    if (evidenceValid && input.summary.reports !== input.evidence.length) {
      issues.push('summary.reports must equal evidence.length')
    }
    if (scenariosValid && input.summary.scenarios !== input.scenarios.length) {
      issues.push('summary.scenarios must equal scenarios.length')
    }
    if (Array.isArray(input.lanes)) {
      const expected = {
        lanes: input.lanes.length,
        verifiedLanes: laneStatuses.passed,
        failedLanes: laneStatuses.failed,
        partialLanes: laneStatuses.partial,
        unattributedLanes: laneStatuses.unattributed,
      }
      for (const [key, value] of Object.entries(expected)) {
        if (input.summary[key] !== value) issues.push(`summary.${key} must equal ${value}`)
      }
      const expectedStatus = laneStatuses.failed > 0
        ? 'failed'
        : laneStatuses.partial + laneStatuses.unattributed > 0 ? 'incomplete' : 'passed'
      if (input.status !== expectedStatus) issues.push(`status must equal ${JSON.stringify(expectedStatus)} for its lanes`)
    }
  }
  throwIssues('matrix', issues, source)
  return structuredClone(input)
}

export function detectContractKind(input, source = 'document') {
  if (!isPlainObject(input)) throw new ContractValidationError('auto', ['root must be an object'], source)
  const candidates = []
  if (input.version !== undefined) candidates.push('scenario')
  if (input.schemaVersion !== undefined) candidates.push('report')
  if (input.matrixVersion !== undefined) candidates.push('matrix')
  if (candidates.length !== 1) {
    throw new ContractValidationError(
      'auto',
      [candidates.length === 0 ? 'no contract discriminator found' : `ambiguous discriminators: ${candidates.join(', ')}`],
      source,
    )
  }
  return candidates[0]
}

export function validateContractDocument(input, kind = 'auto', source = 'document') {
  const resolvedKind = kind === 'auto' ? detectContractKind(input, source) : kind
  if (!CONTRACT_KINDS.includes(resolvedKind)) {
    throw new ContractValidationError('auto', [`kind must be "auto" or one of ${CONTRACT_KINDS.join(', ')}`], source)
  }
  if (resolvedKind === 'scenario') {
    try {
      return { kind: resolvedKind, document: validateScenario(input, source) }
    } catch (error) {
      if (error instanceof ScenarioValidationError) {
        throw new ContractValidationError(resolvedKind, error.issues, source)
      }
      throw error
    }
  }
  if (resolvedKind === 'report') {
    return { kind: resolvedKind, document: validateReportContract(input, source) }
  }
  return { kind: resolvedKind, document: validateMatrixContract(input, source) }
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (isPlainObject(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function contractPackBody() {
  return {
    contractPackVersion: CONTRACT_PACK_VERSION,
    producer: { name: 'dsh-reliability-lab', version: PACKAGE_VERSION },
    contracts: {
      scenario: { version: SCENARIO_VERSION, schema: SCENARIO_JSON_SCHEMA },
      report: { version: REPORT_VERSION, schema: REPORT_JSON_SCHEMA },
      matrix: { version: COMPATIBILITY_MATRIX_VERSION, schema: MATRIX_JSON_SCHEMA },
    },
    adapterProtocol: {
      version: ADAPTER_PROTOCOL_VERSION,
      manifest: {
        version: ADAPTER_MANIFEST_VERSION,
        schema: ADAPTER_MANIFEST_JSON_SCHEMA,
      },
      conformance: {
        version: ADAPTER_CONFORMANCE_VERSION,
        executesAdapterCode: false,
      },
      fixtureDirections: [...ADAPTER_DIRECTIONS],
      reportStatuses: [...REPORT_STATUSES],
      officialSources: [...OFFICIAL_REPORT_SOURCES],
      capabilityIds: [...CAPABILITY_IDS],
      requiredReportEnvelope: ['schemaVersion', 'source', 'status', 'environment', 'summary'],
      compatibilityPolicy: {
        verifiedLaneRequires: [
          'complete scenario coverage',
          'all evidence passed',
          'observed Harness version',
          'observed producer and runtime provenance',
        ],
      },
    },
  }
}

export function createContractPack() {
  const body = contractPackBody()
  const value = createHash('sha256').update(canonicalJson(body)).digest('hex')
  return structuredClone({ ...body, fingerprint: { algorithm: 'sha256', value } })
}

export const CONTRACT_PACK = deepFreeze(createContractPack())
