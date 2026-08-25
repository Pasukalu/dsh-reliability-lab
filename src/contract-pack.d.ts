export type ContractKind = 'scenario' | 'report' | 'matrix'
export type ContractKindInput = ContractKind | 'auto'

export interface ContractFingerprint {
  algorithm: 'sha256'
  value: string
}

export interface ContractPack {
  contractPackVersion: 1
  producer: { name: 'dsh-reliability-lab'; version: string }
  contracts: Record<ContractKind, { version: number; schema: Record<string, unknown> }>
  adapterProtocol: {
    version: 2
    manifest: { version: 1; schema: Record<string, unknown> }
    conformance: { version: 1; executesAdapterCode: false }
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

export const CONTRACT_PACK_VERSION: 1
export const ADAPTER_PROTOCOL_VERSION: 2
export const ADAPTER_MANIFEST_VERSION: 1
export const ADAPTER_CONFORMANCE_VERSION: 1
export const CONTRACT_KINDS: readonly ContractKind[]
export const ADAPTER_DIRECTIONS: readonly ['consumes', 'produces']
export const REPORT_STATUSES: readonly ['passed', 'failed', 'running']
export const OFFICIAL_REPORT_SOURCES: readonly string[]
export const CAPABILITY_IDS: readonly string[]
export const SCENARIO_JSON_SCHEMA: Readonly<Record<string, unknown>>
export const REPORT_JSON_SCHEMA: Readonly<Record<string, unknown>>
export const MATRIX_JSON_SCHEMA: Readonly<Record<string, unknown>>
export const ADAPTER_MANIFEST_JSON_SCHEMA: Readonly<Record<string, unknown>>
export const CONTRACT_PACK: Readonly<ContractPack>

export function createContractPack(): ContractPack
export function detectContractKind(input: unknown, source?: string): ContractKind
export function validateReportContract(input: unknown, source?: string): Record<string, unknown>
export function validateMatrixContract(input: unknown, source?: string): Record<string, unknown>
export function validateContractDocument(
  input: unknown,
  kind?: ContractKindInput,
  source?: string,
): { kind: ContractKind; document: Record<string, unknown> }
