export type CoreContractKind = 'scenario' | 'report' | 'matrix'
export type ContractKind = CoreContractKind | 'adapter-manifest' | 'adapter-conformance'
export type ContractKindInput = ContractKind | 'auto'

export interface ContractFingerprint {
  algorithm: 'sha256'
  value: string
}

export type AdapterFixtureDirection = 'consumes' | 'produces'

export interface AdapterFixtureV1 {
  id: string
  path: string
  kind: CoreContractKind
  direction: AdapterFixtureDirection
  capabilities: string[]
  expectedStatus?: string
}

export interface AdapterManifestV1 {
  manifestVersion: 1
  protocolVersion: number
  adapter: { name: string; version: string; [key: string]: unknown }
  contractPack: { version: number; fingerprint: ContractFingerprint; [key: string]: unknown }
  capabilities: string[]
  fixtures: AdapterFixtureV1[]
  [key: string]: unknown
}

export interface AdapterConformanceCheck {
  id: string
  status: 'passed' | 'failed'
  message: string
  [key: string]: unknown
}

export interface AdapterConformanceEvidence {
  id: string
  path: string
  kind: CoreContractKind
  direction: AdapterFixtureDirection
  capabilities: string[]
  status: 'passed' | 'failed'
  issues: string[]
  [key: string]: unknown
}

export interface AdapterConformanceResultV1 {
  conformanceVersion: 1
  source: 'dsh-reliability-adapter-conformance'
  status: 'passed' | 'failed'
  generatedAt: string
  manifestSource: string
  adapter: AdapterManifestV1['adapter']
  protocol: { declaredVersion: number; runnerVersion: number; [key: string]: unknown }
  contractPack: {
    declared: AdapterManifestV1['contractPack']
    runner: { version: number; fingerprint: ContractFingerprint; [key: string]: unknown }
    [key: string]: unknown
  }
  capabilities: string[]
  summary: {
    checks: number
    passedChecks: number
    failedChecks: number
    fixtures: number
    passedFixtures: number
    failedFixtures: number
    capabilities: number
    [key: string]: unknown
  }
  checks: AdapterConformanceCheck[]
  evidence: AdapterConformanceEvidence[]
  [key: string]: unknown
}

export interface ContractPack {
  contractPackVersion: 1
  producer: { name: 'dsh-reliability-lab'; version: string }
  contracts: Record<CoreContractKind, { version: number; schema: Record<string, unknown> }>
  adapterProtocol: {
    version: 2
    manifest: { version: 1; schema: Record<string, unknown> }
    conformance: { version: 1; schema: Record<string, unknown>; executesAdapterCode: false }
    fixtureDirections: string[]
    reportStatuses: string[]
    officialSources: string[]
    capabilityIds: string[]
    requiredReportEnvelope: string[]
    compatibilityPolicy: { verifiedLaneRequires: string[] }
  }
  fingerprint: ContractFingerprint
}

export class ContractValidationError extends Error {
  constructor(kind: string, issues: string[], source?: string)
  kind: string
  source: string
  issues: string[]
}

export class AdapterManifestValidationError extends ContractValidationError {
  constructor(issues: string[], source?: string)
}

export const CONTRACT_PACK_VERSION: 1
export const ADAPTER_PROTOCOL_VERSION: 2
export const ADAPTER_MANIFEST_VERSION: 1
export const ADAPTER_CONFORMANCE_VERSION: 1
export const CORE_CONTRACT_KINDS: readonly CoreContractKind[]
export const CONTRACT_KINDS: readonly ContractKind[]
export const ADAPTER_DIRECTIONS: readonly ['consumes', 'produces']
export const REPORT_STATUSES: readonly ['passed', 'failed', 'running']
export const OFFICIAL_REPORT_SOURCES: readonly string[]
export const CAPABILITY_IDS: readonly string[]
export const SCENARIO_JSON_SCHEMA: Readonly<Record<string, unknown>>
export const REPORT_JSON_SCHEMA: Readonly<Record<string, unknown>>
export const MATRIX_JSON_SCHEMA: Readonly<Record<string, unknown>>
export const ADAPTER_MANIFEST_JSON_SCHEMA: Readonly<Record<string, unknown>>
export const ADAPTER_CONFORMANCE_JSON_SCHEMA: Readonly<Record<string, unknown>>
export const CONTRACT_PACK: Readonly<ContractPack>

export function createContractPack(): ContractPack
export function detectContractKind(input: unknown, source?: string): ContractKind
export function validateReportContract(input: unknown, source?: string): Record<string, unknown>
export function validateMatrixContract(input: unknown, source?: string): Record<string, unknown>
export function validateAdapterManifest(input: unknown, source?: string): AdapterManifestV1
export function validateAdapterConformanceResult(
  input: unknown,
  source?: string,
): AdapterConformanceResultV1
export function validateContractDocument(
  input: unknown,
  kind?: ContractKindInput,
  source?: string,
): {
  kind: ContractKind
  document: Record<string, unknown> | AdapterManifestV1 | AdapterConformanceResultV1
}
