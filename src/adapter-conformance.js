import { readFile, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import {
  ADAPTER_CONFORMANCE_VERSION,
  ADAPTER_PROTOCOL_VERSION,
  CONTRACT_PACK,
  CONTRACT_PACK_VERSION,
  ContractValidationError,
  validateAdapterConformanceResult,
  validateAdapterManifest,
  validateContractDocument,
} from './contract-pack.js'

export {
  AdapterManifestValidationError,
  validateAdapterConformanceResult,
  validateAdapterManifest,
} from './contract-pack.js'

const DEFAULT_MAX_FIXTURE_BYTES = 4 * 1024 * 1024
const MAX_FIXTURE_BYTES = 64 * 1024 * 1024

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== ''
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
  return validateAdapterConformanceResult({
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
  }, `${source} conformance result`)
}
