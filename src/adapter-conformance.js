import { readFile, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { isPlainObject } from './contracts.js'
import {
  ADAPTER_CONFORMANCE_VERSION,
  ADAPTER_DIRECTIONS,
  ADAPTER_MANIFEST_VERSION,
  ADAPTER_PROTOCOL_VERSION,
  CAPABILITY_IDS,
  CONTRACT_KINDS,
  CONTRACT_PACK,
  CONTRACT_PACK_VERSION,
  ContractValidationError,
  REPORT_STATUSES,
  validateContractDocument,
} from './contract-pack.js'

const DEFAULT_MAX_FIXTURE_BYTES = 4 * 1024 * 1024
const MAX_FIXTURE_BYTES = 64 * 1024 * 1024
const MATRIX_STATUSES = new Set(['passed', 'failed', 'incomplete'])
const ADAPTER_NAME_PATTERN = /^(?:@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/
const ADAPTER_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.+_-]*$/

export class AdapterManifestValidationError extends ContractValidationError {
  constructor(issues, source = 'adapter manifest') {
    super('adapter manifest', issues, source)
    this.name = 'AdapterManifestValidationError'
  }
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== ''
}

function positiveInteger(value) {
  return Number.isInteger(value) && value > 0
}

function validateStringSet(value, path, issues, allowed, { nonEmpty: required = false } = {}) {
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
  } else if (fixture.kind === 'matrix' && !MATRIX_STATUSES.has(fixture.expectedStatus)) {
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
  if (!positiveInteger(input.protocolVersion)) {
    issues.push('protocolVersion must be a positive integer')
  }
  if (!isPlainObject(input.adapter)) {
    issues.push('adapter must be an object')
  } else {
    if (!nonEmpty(input.adapter.name) || !ADAPTER_NAME_PATTERN.test(input.adapter.name)) {
      issues.push('adapter.name must be a stable package-style identifier')
    }
    if (!nonEmpty(input.adapter.version) || !ADAPTER_VERSION_PATTERN.test(input.adapter.version)) {
      issues.push('adapter.version must use letters, digits, dot, plus, underscore, or hyphen')
    }
  }
  if (!isPlainObject(input.contractPack)) {
    issues.push('contractPack must be an object')
  } else {
    if (!positiveInteger(input.contractPack.version)) {
      issues.push('contractPack.version must be a positive integer')
    }
    if (!isPlainObject(input.contractPack.fingerprint)) {
      issues.push('contractPack.fingerprint must be an object')
    } else {
      if (input.contractPack.fingerprint.algorithm !== 'sha256') {
        issues.push('contractPack.fingerprint.algorithm must equal "sha256"')
      }
      if (!/^[a-f0-9]{64}$/.test(input.contractPack.fingerprint.value ?? '')) {
        issues.push('contractPack.fingerprint.value must be 64 lowercase hexadecimal characters')
      }
    }
  }

  const capabilities = validateStringSet(
    input.capabilities,
    'capabilities',
    issues,
    CAPABILITY_IDS,
    { nonEmpty: true },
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
      if (!CONTRACT_KINDS.includes(fixture.kind)) {
        issues.push(`${path}.kind must be one of ${CONTRACT_KINDS.join(', ')}`)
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
        { nonEmpty: true },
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

function check(id, passed, message) {
  return { id, status: passed ? 'passed' : 'failed', message }
}

function errorIssues(error) {
  if (error instanceof ContractValidationError) return [...error.issues]
  return [error instanceof Error ? error.message : String(error)]
}

function maxFixtureBytes(value) {
  if (value === undefined) return DEFAULT_MAX_FIXTURE_BYTES
  if (!Number.isInteger(value) || value < 1 || value > MAX_FIXTURE_BYTES) {
    throw new RangeError(`maxFixtureBytes must be an integer from 1 to ${MAX_FIXTURE_BYTES}`)
  }
  return value
}

function conformanceTimestamp(value) {
  if (value === undefined) return new Date().toISOString()
  if (!nonEmpty(value) || Number.isNaN(Date.parse(value))) {
    throw new TypeError('generatedAt must be an ISO date-time when provided')
  }
  return value
}

function isConfined(root, target) {
  const child = relative(root, target)
  return child !== '' && child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child)
}

async function loadFixture(baseDirectory, fixture, byteLimit) {
  const lexicalTarget = resolve(baseDirectory, fixture.path)
  const [realBase, realTarget] = await Promise.all([realpath(baseDirectory), realpath(lexicalTarget)])
  if (!isConfined(realBase, realTarget)) {
    throw new Error('fixture resolves outside the adapter manifest directory')
  }
  const metadata = await stat(realTarget)
  if (!metadata.isFile()) throw new Error('fixture path is not a regular file')
  if (metadata.size > byteLimit) {
    throw new Error(`fixture exceeds the ${byteLimit}-byte input limit`)
  }
  const text = await readFile(realTarget, 'utf8')
  try {
    return { document: JSON.parse(text), resolvedPath: realTarget }
  } catch {
    throw new Error('fixture is not valid JSON')
  }
}

export async function runAdapterConformance(input, options = {}) {
  const source = options.source ?? 'adapter manifest'
  const manifest = validateAdapterManifest(input, source)
  const baseDirectory = resolve(options.baseDir ?? dirname(resolve(source)))
  const byteLimit = maxFixtureBytes(options.maxFixtureBytes)
  const checks = []
  const evidence = []

  checks.push(check(
    'protocol.version',
    manifest.protocolVersion === ADAPTER_PROTOCOL_VERSION,
    manifest.protocolVersion === ADAPTER_PROTOCOL_VERSION
      ? `adapter protocol v${ADAPTER_PROTOCOL_VERSION}`
      : `declared v${manifest.protocolVersion}; runner requires v${ADAPTER_PROTOCOL_VERSION}`,
  ))
  checks.push(check(
    'contract-pack.version',
    manifest.contractPack.version === CONTRACT_PACK_VERSION,
    manifest.contractPack.version === CONTRACT_PACK_VERSION
      ? `contract pack v${CONTRACT_PACK_VERSION}`
      : `declared v${manifest.contractPack.version}; runner requires v${CONTRACT_PACK_VERSION}`,
  ))
  const fingerprintMatches =
    manifest.contractPack.fingerprint.algorithm === CONTRACT_PACK.fingerprint.algorithm &&
    manifest.contractPack.fingerprint.value === CONTRACT_PACK.fingerprint.value
  checks.push(check(
    'contract-pack.fingerprint',
    fingerprintMatches,
    fingerprintMatches
      ? `sha256:${CONTRACT_PACK.fingerprint.value}`
      : `declared sha256:${manifest.contractPack.fingerprint.value}; ` +
        `runner uses sha256:${CONTRACT_PACK.fingerprint.value}`,
  ))

  for (const fixture of manifest.fixtures) {
    const issues = []
    try {
      const { document, resolvedPath } = await loadFixture(baseDirectory, fixture, byteLimit)
      const validated = validateContractDocument(document, fixture.kind, resolvedPath).document
      if (fixture.expectedStatus !== undefined && validated.status !== fixture.expectedStatus) {
        issues.push(
          `expected status ${JSON.stringify(fixture.expectedStatus)}, received ` +
          JSON.stringify(validated.status),
        )
      }
    } catch (error) {
      issues.push(...errorIssues(error))
    }
    const passed = issues.length === 0
    checks.push(check(
      `fixture.${fixture.id}`,
      passed,
      passed ? `valid ${fixture.direction} ${fixture.kind} fixture` : issues.join('; '),
    ))
    evidence.push({
      id: fixture.id,
      path: fixture.path,
      kind: fixture.kind,
      direction: fixture.direction,
      capabilities: [...fixture.capabilities],
      status: passed ? 'passed' : 'failed',
      issues,
    })
  }

  const passedChecks = checks.filter((item) => item.status === 'passed').length
  const passedFixtures = evidence.filter((item) => item.status === 'passed').length
  return {
    conformanceVersion: ADAPTER_CONFORMANCE_VERSION,
    source: 'dsh-reliability-adapter-conformance',
    status: passedChecks === checks.length ? 'passed' : 'failed',
    generatedAt: conformanceTimestamp(options.generatedAt),
    manifestSource: source,
    adapter: structuredClone(manifest.adapter),
    protocol: {
      declaredVersion: manifest.protocolVersion,
      runnerVersion: ADAPTER_PROTOCOL_VERSION,
    },
    contractPack: {
      declared: structuredClone(manifest.contractPack),
      runner: {
        version: CONTRACT_PACK_VERSION,
        fingerprint: structuredClone(CONTRACT_PACK.fingerprint),
      },
    },
    capabilities: [...manifest.capabilities],
    summary: {
      checks: checks.length,
      passedChecks,
      failedChecks: checks.length - passedChecks,
      fixtures: evidence.length,
      passedFixtures,
      failedFixtures: evidence.length - passedFixtures,
      capabilities: manifest.capabilities.length,
    },
    checks,
    evidence,
  }
}
