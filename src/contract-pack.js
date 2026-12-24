import { createHash } from 'node:crypto'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import {
  REPORT_VERSION,
  SCENARIO_VERSION,
  ScenarioValidationError,
  isPlainObject,
  validateScenario,
} from './contracts.js'
import {
  COMPATIBILITY_MATRIX_VERSION,
  compatibilityMatrixFromEvidence,
  inspectReportOutcome,
} from './compatibility.js'
import { PACKAGE_VERSION } from './version.js'

export const CONTRACT_PACK_VERSION = 1
export const ADAPTER_PROTOCOL_VERSION = 2
export const ADAPTER_MANIFEST_VERSION = 1
export const ADAPTER_CONFORMANCE_VERSION = 1

export const CORE_CONTRACT_KINDS = Object.freeze(['scenario', 'report', 'matrix'])
export const CONTRACT_KINDS = Object.freeze([
  ...CORE_CONTRACT_KINDS,
  'adapter-manifest',
  'adapter-conformance',
])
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
const positiveIntegerSchema = { type: 'integer', minimum: 1 }
const contractFingerprintSchema = {
  type: 'object',
  required: ['algorithm', 'value'],
  properties: {
    algorithm: { const: 'sha256' },
    value: { type: 'string', pattern: '^[a-f0-9]{64}$' },
  },
  additionalProperties: false,
}
const adapterIdentitySchema = {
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
}
const capabilityArraySchema = {
  type: 'array',
  minItems: 1,
  uniqueItems: true,
  items: { enum: CAPABILITY_IDS },
}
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
    protocolVersion: positiveIntegerSchema,
    adapter: adapterIdentitySchema,
    contractPack: {
      type: 'object',
      required: ['version', 'fingerprint'],
      properties: {
        version: positiveIntegerSchema,
        fingerprint: contractFingerprintSchema,
      },
      additionalProperties: true,
    },
    capabilities: capabilityArraySchema,
    fixtures: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['id', 'path', 'kind', 'direction', 'capabilities'],
        properties: {
          id: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._-]*$' },
          path: nonEmptyString,
          kind: { enum: CORE_CONTRACT_KINDS },
          direction: { enum: ADAPTER_DIRECTIONS },
          capabilities: capabilityArraySchema,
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

export const ADAPTER_CONFORMANCE_JSON_SCHEMA = deepFreeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: `urn:dsh-reliability-lab:adapter-conformance:v${ADAPTER_CONFORMANCE_VERSION}`,
  title: `dsh-reliability-lab Adapter Conformance Result v${ADAPTER_CONFORMANCE_VERSION}`,
  description: 'Payload-free, machine-verifiable adapter conformance evidence.',
  type: 'object',
  required: [
    'conformanceVersion',
    'source',
    'status',
    'generatedAt',
    'manifestSource',
    'adapter',
    'protocol',
    'contractPack',
    'capabilities',
    'summary',
    'checks',
    'evidence',
  ],
  properties: {
    conformanceVersion: { const: ADAPTER_CONFORMANCE_VERSION },
    source: { const: 'dsh-reliability-adapter-conformance' },
    status: { enum: ['passed', 'failed'] },
    generatedAt: { type: 'string', format: 'date-time' },
    manifestSource: nonEmptyString,
    adapter: adapterIdentitySchema,
    protocol: {
      type: 'object',
      required: ['declaredVersion', 'runnerVersion'],
      properties: {
        declaredVersion: positiveIntegerSchema,
        runnerVersion: { const: ADAPTER_PROTOCOL_VERSION },
      },
      additionalProperties: true,
    },
    contractPack: {
      type: 'object',
      required: ['declared', 'runner'],
      properties: {
        declared: {
          type: 'object',
          required: ['version', 'fingerprint'],
          properties: { version: positiveIntegerSchema, fingerprint: contractFingerprintSchema },
          additionalProperties: true,
        },
        runner: {
          type: 'object',
          required: ['version', 'fingerprint'],
          properties: {
            version: { const: CONTRACT_PACK_VERSION },
            fingerprint: contractFingerprintSchema,
          },
          additionalProperties: true,
        },
      },
      additionalProperties: true,
    },
    capabilities: capabilityArraySchema,
    summary: {
      type: 'object',
      required: [
        'checks',
        'passedChecks',
        'failedChecks',
        'fixtures',
        'passedFixtures',
        'failedFixtures',
        'capabilities',
      ],
      additionalProperties: nonNegativeInteger,
    },
    checks: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['id', 'status', 'message'],
        properties: {
          id: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._-]*$' },
          status: { enum: ['passed', 'failed'] },
          message: nonEmptyString,
        },
        additionalProperties: true,
      },
    },
    evidence: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['id', 'path', 'kind', 'direction', 'capabilities', 'status', 'issues'],
        properties: {
          id: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._-]*$' },
          path: nonEmptyString,
          kind: { enum: CORE_CONTRACT_KINDS },
          direction: { enum: ADAPTER_DIRECTIONS },
          capabilities: capabilityArraySchema,
          status: { enum: ['passed', 'failed'] },
          issues: { type: 'array', items: nonEmptyString },
        },
        additionalProperties: true,
      },
    },
  },
  additionalProperties: true,
  $comment: 'Summary counts, capability coverage, and check/evidence status agreement are runtime checks.',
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

export class AdapterManifestValidationError extends ContractValidationError {
  constructor(issues, source = 'adapter manifest') {
    super('adapter-manifest', issues, source)
    this.name = 'AdapterManifestValidationError'
  }
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== ''
}

function validDate(value) {
  return nonEmpty(value) && !Number.isNaN(Date.parse(value))
}

function validIsoDateTime(value) {
  return validDate(value) &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
}

function positiveInteger(value) {
  return Number.isInteger(value) && value > 0
}

const ADAPTER_NAME_PATTERN = /^(?:@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/
const ADAPTER_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.+_-]*$/

function validateAdapterIdentity(adapter, path, issues) {
  if (!isPlainObject(adapter)) {
    issues.push(`${path} must be an object`)
    return
  }
  if (!nonEmpty(adapter.name) || !ADAPTER_NAME_PATTERN.test(adapter.name)) {
    issues.push(`${path}.name must be a stable package-style identifier`)
  }
  if (!nonEmpty(adapter.version) || !ADAPTER_VERSION_PATTERN.test(adapter.version)) {
    issues.push(`${path}.version must use letters, digits, dot, plus, underscore, or hyphen`)
  }
}

function validateFingerprint(fingerprint, path, issues) {
  if (!isPlainObject(fingerprint)) {
    issues.push(`${path} must be an object`)
    return
  }
  if (fingerprint.algorithm !== 'sha256') issues.push(`${path}.algorithm must equal "sha256"`)
  if (!/^[a-f0-9]{64}$/.test(fingerprint.value ?? '')) {
    issues.push(`${path}.value must be 64 lowercase hexadecimal characters`)
  }
}

function validatePackBinding(binding, path, issues) {
  if (!isPlainObject(binding)) {
    issues.push(`${path} must be an object`)
    return
  }
  if (!positiveInteger(binding.version)) issues.push(`${path}.version must be a positive integer`)
  validateFingerprint(binding.fingerprint, `${path}.fingerprint`, issues)
}

function validateStringSet(value, path, issues, allowed, { required = false } = {}) {
  if (!Array.isArray(value) || (required && value.length === 0)) {
    issues.push(`${path} must be ${required ? 'a non-empty' : 'an'} array`)
    return []
  }
  const values = []
  const seen = new Set()
  value.forEach((item, index) => {
    if (!nonEmpty(item)) {
      issues.push(`${path}[${index}] must be a non-empty string`)
      return
    }
    if (!allowed.includes(item)) {
      issues.push(`${path}[${index}] is not supported: ${JSON.stringify(item)}`)
      return
    }
    if (seen.has(item)) {
      issues.push(`${path}[${index}] duplicates ${JSON.stringify(item)}`)
      return
    }
    seen.add(item)
    values.push(item)
  })
  return values
}

function portableRelativePath(value) {
  if (!nonEmpty(value) || /[\u0000-\u001f\u007f]/.test(value)) return false
  if (value.includes('\\')) return false
  if (isAbsolute(value) || /^[A-Za-z]:[\\/]/.test(value)) return false
  const root = resolve(sep, 'adapter-root')
  const target = resolve(root, value)
  const child = relative(root, target)
  return child !== '' && child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child)
}

function validateExpectedStatus(fixture, path, issues) {
  if (fixture.expectedStatus === undefined) return
  if (!nonEmpty(fixture.expectedStatus)) {
    issues.push(`${path}.expectedStatus must be a non-empty string when provided`)
    return
  }
  if (fixture.kind === 'scenario') {
    issues.push(`${path}.expectedStatus is not supported for scenario fixtures`)
  } else if (fixture.kind === 'report' && !REPORT_STATUSES.includes(fixture.expectedStatus)) {
    issues.push(`${path}.expectedStatus is not a Report status`)
  } else if (fixture.kind === 'matrix' && !['passed', 'failed', 'incomplete'].includes(fixture.expectedStatus)) {
    issues.push(`${path}.expectedStatus is not a Matrix status`)
  }
}

export function validateAdapterManifest(input, source = 'adapter manifest') {
  const issues = []
  if (!isPlainObject(input)) {
    throw new AdapterManifestValidationError(['root must be an object'], source)
  }
  if (input.manifestVersion !== ADAPTER_MANIFEST_VERSION) {
    issues.push(`manifestVersion must equal ${ADAPTER_MANIFEST_VERSION}`)
  }
  if (!positiveInteger(input.protocolVersion)) issues.push('protocolVersion must be a positive integer')
  validateAdapterIdentity(input.adapter, 'adapter', issues)
  validatePackBinding(input.contractPack, 'contractPack', issues)

  const capabilities = validateStringSet(
    input.capabilities,
    'capabilities',
    issues,
    CAPABILITY_IDS,
    { required: true },
  )
  const declaredCapabilities = new Set(capabilities)
  const coveredCapabilities = new Set()
  const fixtureIds = new Set()
  if (!Array.isArray(input.fixtures) || input.fixtures.length === 0) {
    issues.push('fixtures must be a non-empty array')
  } else {
    input.fixtures.forEach((fixture, index) => {
      const path = `fixtures[${index}]`
      if (!isPlainObject(fixture)) {
        issues.push(`${path} must be an object`)
        return
      }
      if (!nonEmpty(fixture.id) || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(fixture.id)) {
        issues.push(`${path}.id must use letters, digits, dot, underscore, or hyphen`)
      } else if (fixtureIds.has(fixture.id)) {
        issues.push(`${path}.id duplicates ${JSON.stringify(fixture.id)}`)
      } else {
        fixtureIds.add(fixture.id)
      }
      if (!CORE_CONTRACT_KINDS.includes(fixture.kind)) {
        issues.push(`${path}.kind must be one of ${CORE_CONTRACT_KINDS.join(', ')}`)
      }
      if (!ADAPTER_DIRECTIONS.includes(fixture.direction)) {
        issues.push(`${path}.direction must be one of ${ADAPTER_DIRECTIONS.join(', ')}`)
      }
      if (!portableRelativePath(fixture.path)) {
        issues.push(`${path}.path must be a confined relative file path`)
      }
      const fixtureCapabilities = validateStringSet(
        fixture.capabilities,
        `${path}.capabilities`,
        issues,
        CAPABILITY_IDS,
        { required: true },
      )
      for (const capability of fixtureCapabilities) {
        if (!declaredCapabilities.has(capability)) {
          issues.push(`${path}.capabilities contains undeclared capability ${JSON.stringify(capability)}`)
        } else {
          coveredCapabilities.add(capability)
        }
      }
      validateExpectedStatus(fixture, path, issues)
    })
  }
  for (const capability of declaredCapabilities) {
    if (!coveredCapabilities.has(capability)) {
      issues.push(`capability ${JSON.stringify(capability)} is not covered by any fixture`)
    }
  }
  if (issues.length > 0) throw new AdapterManifestValidationError(issues, source)
  return structuredClone(input)
}

function validateConformanceSummary(summary, expected, issues) {
  const keys = [
    'checks',
    'passedChecks',
    'failedChecks',
    'fixtures',
    'passedFixtures',
    'failedFixtures',
    'capabilities',
  ]
  if (!isPlainObject(summary)) {
    issues.push('summary must be an object')
    return
  }
  for (const key of keys) {
    if (!nonNegativeCount(summary[key])) issues.push(`summary.${key} must be a non-negative integer`)
  }
  for (const [key, value] of Object.entries(summary)) {
    if (!keys.includes(key) && !nonNegativeCount(value)) {
      issues.push(`summary.${key} must be a non-negative integer`)
    }
  }
  for (const [key, value] of Object.entries(expected)) {
    if (summary[key] !== value) issues.push(`summary.${key} must equal ${value}`)
  }
}

function validateConformanceCheckStatus(statuses, id, passed, issues) {
  const actual = statuses.get(id)
  if (actual === undefined || !['passed', 'failed'].includes(actual)) return
  const expected = passed ? 'passed' : 'failed'
  if (actual !== expected) {
    issues.push(`check ${JSON.stringify(id)} status must equal ${JSON.stringify(expected)} for its binding`)
  }
}

export function validateAdapterConformanceResult(input, source = 'document') {
  const issues = []
  if (!isPlainObject(input)) {
    throw new ContractValidationError('adapter-conformance', ['root must be an object'], source)
  }
  if (input.conformanceVersion !== ADAPTER_CONFORMANCE_VERSION) {
    issues.push(`conformanceVersion must equal ${ADAPTER_CONFORMANCE_VERSION}`)
  }
  if (input.source !== 'dsh-reliability-adapter-conformance') {
    issues.push('source must equal "dsh-reliability-adapter-conformance"')
  }
  if (!['passed', 'failed'].includes(input.status)) issues.push('status must be "passed" or "failed"')
  if (!validIsoDateTime(input.generatedAt)) issues.push('generatedAt must be an ISO date-time')
  if (!nonEmpty(input.manifestSource)) issues.push('manifestSource must be a non-empty string')
  validateAdapterIdentity(input.adapter, 'adapter', issues)

  if (!isPlainObject(input.protocol)) {
    issues.push('protocol must be an object')
  } else {
    if (!positiveInteger(input.protocol.declaredVersion)) {
      issues.push('protocol.declaredVersion must be a positive integer')
    }
    if (input.protocol.runnerVersion !== ADAPTER_PROTOCOL_VERSION) {
      issues.push(`protocol.runnerVersion must equal ${ADAPTER_PROTOCOL_VERSION}`)
    }
  }
  if (!isPlainObject(input.contractPack)) {
    issues.push('contractPack must be an object')
  } else {
    validatePackBinding(input.contractPack.declared, 'contractPack.declared', issues)
    validatePackBinding(input.contractPack.runner, 'contractPack.runner', issues)
    if (
      isPlainObject(input.contractPack.runner) &&
      input.contractPack.runner.version !== CONTRACT_PACK_VERSION
    ) {
      issues.push(`contractPack.runner.version must equal ${CONTRACT_PACK_VERSION}`)
    }
  }

  const capabilities = validateStringSet(
    input.capabilities,
    'capabilities',
    issues,
    CAPABILITY_IDS,
    { required: true },
  )
  const declaredCapabilities = new Set(capabilities)
  const coveredCapabilities = new Set()
  const checkIds = new Set()
  const checkStatuses = new Map()
  let passedChecks = 0
  let failedChecks = 0
  if (!Array.isArray(input.checks) || input.checks.length === 0) {
    issues.push('checks must be a non-empty array')
  } else {
    input.checks.forEach((item, index) => {
      const path = `checks[${index}]`
      if (!isPlainObject(item)) {
        issues.push(`${path} must be an object`)
        return
      }
      if (!nonEmpty(item.id) || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(item.id)) {
        issues.push(`${path}.id must use letters, digits, dot, underscore, or hyphen`)
      } else if (checkIds.has(item.id)) {
        issues.push(`${path}.id duplicates ${JSON.stringify(item.id)}`)
      } else {
        checkIds.add(item.id)
        checkStatuses.set(item.id, item.status)
      }
      if (!['passed', 'failed'].includes(item.status)) {
        issues.push(`${path}.status must be "passed" or "failed"`)
      } else if (item.status === 'passed') {
        passedChecks += 1
      } else {
        failedChecks += 1
      }
      if (!nonEmpty(item.message)) issues.push(`${path}.message must be a non-empty string`)
    })
    for (const requiredId of ['protocol.version', 'contract-pack.version', 'contract-pack.fingerprint']) {
      if (!checkIds.has(requiredId)) issues.push(`checks must contain ${JSON.stringify(requiredId)}`)
    }
  }
  validateConformanceCheckStatus(
    checkStatuses,
    'protocol.version',
    positiveInteger(input.protocol?.declaredVersion) &&
      input.protocol.declaredVersion === input.protocol.runnerVersion,
    issues,
  )
  validateConformanceCheckStatus(
    checkStatuses,
    'contract-pack.version',
    positiveInteger(input.contractPack?.declared?.version) &&
      input.contractPack.declared.version === input.contractPack.runner?.version,
    issues,
  )
  const declaredFingerprint = input.contractPack?.declared?.fingerprint
  const runnerFingerprint = input.contractPack?.runner?.fingerprint
  validateConformanceCheckStatus(
    checkStatuses,
    'contract-pack.fingerprint',
    isPlainObject(declaredFingerprint) &&
      isPlainObject(runnerFingerprint) &&
      declaredFingerprint.algorithm === runnerFingerprint.algorithm &&
      declaredFingerprint.value === runnerFingerprint.value,
    issues,
  )

  const evidenceIds = new Set()
  let passedFixtures = 0
  let failedFixtures = 0
  if (!Array.isArray(input.evidence) || input.evidence.length === 0) {
    issues.push('evidence must be a non-empty array')
  } else {
    input.evidence.forEach((item, index) => {
      const path = `evidence[${index}]`
      if (!isPlainObject(item)) {
        issues.push(`${path} must be an object`)
        return
      }
      if (!nonEmpty(item.id) || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(item.id)) {
        issues.push(`${path}.id must use letters, digits, dot, underscore, or hyphen`)
      } else if (evidenceIds.has(item.id)) {
        issues.push(`${path}.id duplicates ${JSON.stringify(item.id)}`)
      } else {
        evidenceIds.add(item.id)
      }
      if (!portableRelativePath(item.path)) issues.push(`${path}.path must be a confined relative file path`)
      if (!CORE_CONTRACT_KINDS.includes(item.kind)) {
        issues.push(`${path}.kind must be one of ${CORE_CONTRACT_KINDS.join(', ')}`)
      }
      if (!ADAPTER_DIRECTIONS.includes(item.direction)) {
        issues.push(`${path}.direction must be one of ${ADAPTER_DIRECTIONS.join(', ')}`)
      }
      const itemCapabilities = validateStringSet(
        item.capabilities,
        `${path}.capabilities`,
        issues,
        CAPABILITY_IDS,
        { required: true },
      )
      for (const capability of itemCapabilities) {
        if (!declaredCapabilities.has(capability)) {
          issues.push(`${path}.capabilities contains undeclared capability ${JSON.stringify(capability)}`)
        } else {
          coveredCapabilities.add(capability)
        }
      }
      if (!['passed', 'failed'].includes(item.status)) {
        issues.push(`${path}.status must be "passed" or "failed"`)
      } else if (item.status === 'passed') {
        passedFixtures += 1
      } else {
        failedFixtures += 1
      }
      if (!Array.isArray(item.issues) || !item.issues.every(nonEmpty)) {
        issues.push(`${path}.issues must be an array of non-empty strings`)
      } else if (item.status === 'passed' && item.issues.length > 0) {
        issues.push(`${path}.issues must be empty when status is "passed"`)
      } else if (item.status === 'failed' && item.issues.length === 0) {
        issues.push(`${path}.issues must not be empty when status is "failed"`)
      }
      const fixtureCheck = checkStatuses.get(`fixture.${item.id}`)
      if (fixtureCheck === undefined) {
        issues.push(`checks must contain ${JSON.stringify(`fixture.${item.id}`)}`)
      } else if (fixtureCheck !== item.status) {
        issues.push(`${path}.status must equal its fixture check status`)
      }
    })
  }
  for (const capability of declaredCapabilities) {
    if (!coveredCapabilities.has(capability)) {
      issues.push(`capability ${JSON.stringify(capability)} is not covered by evidence`)
    }
  }
  for (const id of checkIds) {
    if (id.startsWith('fixture.') && !evidenceIds.has(id.slice('fixture.'.length))) {
      issues.push(`evidence must contain an item for check ${JSON.stringify(id)}`)
    }
  }

  const expected = {
    checks: Array.isArray(input.checks) ? input.checks.length : 0,
    passedChecks,
    failedChecks,
    fixtures: Array.isArray(input.evidence) ? input.evidence.length : 0,
    passedFixtures,
    failedFixtures,
    capabilities: capabilities.length,
  }
  validateConformanceSummary(input.summary, expected, issues)
  if (Array.isArray(input.checks)) {
    const expectedStatus = failedChecks === 0 && passedChecks === input.checks.length ? 'passed' : 'failed'
    if (input.status !== expectedStatus) {
      issues.push(`status must equal ${JSON.stringify(expectedStatus)} for its checks`)
    }
  }
  throwIssues('adapter-conformance', issues, source)
  return structuredClone(input)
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
  issues.push(...inspectReportOutcome(input).issues)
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

function validateCompatibilityEvidence(evidence, issues) {
  if (evidence.length === 0) issues.push('evidence must not be empty')
  const indices = new Set()
  for (const [index, item] of evidence.entries()) {
    const path = `evidence[${index}]`
    if (!isPlainObject(item)) {
      issues.push(`${path} must be an object`)
      continue
    }
    if (!Number.isSafeInteger(item.index) || item.index < 0 || item.index >= evidence.length ||
        indices.has(item.index)) {
      issues.push(`${path}.index must uniquely identify a report in evidence`)
    } else {
      indices.add(item.index)
    }
    if (item.reportFile !== null && !nonEmpty(item.reportFile)) {
      issues.push(`${path}.reportFile must be null or a non-empty string`)
    }
    if (item.reportSchemaVersion !== null && !Number.isSafeInteger(item.reportSchemaVersion)) {
      issues.push(`${path}.reportSchemaVersion must be null or an integer`)
    }
    for (const key of [
      'producer', 'producerVersion', 'harnessVersion', 'harnessVersionSource',
      'nodeVersion', 'platform', 'arch', 'source', 'scenario',
    ]) {
      if (!nonEmpty(item[key]) || item[key].trim() !== item[key]) {
        issues.push(`${path}.${key} must be a normalized non-empty string`)
      }
    }
    if (!['passed', 'failed', 'unknown'].includes(item.status)) {
      issues.push(`${path}.status must be "passed", "failed", or "unknown"`)
    }
    for (const key of ['failedAssertions', 'infrastructureErrors']) {
      if (item[key] !== null && (!Number.isSafeInteger(item[key]) || item[key] < 0)) {
        issues.push(`${path}.${key} must be null or a non-negative integer`)
      }
    }
    if (item.status === 'passed' && (item.failedAssertions > 0 || item.infrastructureErrors > 0)) {
      issues.push(`${path}.status "passed" contradicts failure counts`)
    }
    if (!Array.isArray(item.capabilities) ||
        !Array.from(item.capabilities).every((value) => nonEmpty(value) && value.trim() === value) ||
        new Set(item.capabilities).size !== item.capabilities.length) {
      issues.push(`${path}.capabilities must be unique normalized strings`)
    }
  }
}

// Compare only the core projection, preserving extra adapter fields and permitting
// harmless reordering of lanes, cells and their evidence references.
function compareCompatibilityProjection(actual, expected, path, issues) {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) {
      issues.push(`${path} must contain ${expected.length} entries derived from evidence`)
      return
    }
    if (expected.length === 0) return
    if (typeof expected[0] === 'string') {
      const values = new Set(actual)
      if (values.size !== actual.length || !expected.every((value) => values.has(value))) {
        issues.push(`${path} must match the unique values derived from evidence`)
      }
      return
    }
    const identity = ['id', 'scenario', 'index'].find((key) => Object.hasOwn(expected[0], key))
    const byIdentity = new Map()
    for (const item of actual) {
      if (!isPlainObject(item) || byIdentity.has(item[identity])) {
        issues.push(`${path} must contain uniquely identified objects derived from evidence`)
        return
      }
      byIdentity.set(item[identity], item)
    }
    expected.forEach((item, index) => {
      compareCompatibilityProjection(byIdentity.get(item[identity]), item, `${path}[${index}]`, issues)
    })
    return
  }
  if (isPlainObject(expected)) {
    if (!isPlainObject(actual)) {
      issues.push(`${path} must be an object derived from evidence`)
      return
    }
    for (const [key, value] of Object.entries(expected)) {
      compareCompatibilityProjection(actual[key], value, `${path}.${key}`, issues)
    }
  } else if (actual !== expected) {
    issues.push(`${path} does not match the value derived from evidence`)
  }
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
  if (scenariosValid && evidenceValid) {
    const before = issues.length
    validateCompatibilityEvidence(input.evidence, issues)
    if (issues.length === before) {
      const expected = compatibilityMatrixFromEvidence(input.evidence, {
        expectedScenarios: input.scenarios,
      })
      for (const key of ['scenarios', 'lanes', 'summary', 'status']) {
        compareCompatibilityProjection(input[key], expected[key], key, issues)
      }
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
  if (input.manifestVersion !== undefined) candidates.push('adapter-manifest')
  if (input.conformanceVersion !== undefined) candidates.push('adapter-conformance')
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
  if (resolvedKind === 'matrix') {
    return { kind: resolvedKind, document: validateMatrixContract(input, source) }
  }
  if (resolvedKind === 'adapter-manifest') {
    return { kind: resolvedKind, document: validateAdapterManifest(input, source) }
  }
  return { kind: resolvedKind, document: validateAdapterConformanceResult(input, source) }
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
        schema: ADAPTER_CONFORMANCE_JSON_SCHEMA,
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
