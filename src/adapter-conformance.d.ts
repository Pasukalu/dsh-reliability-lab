import { ContractValidationError, type ContractFingerprint, type ContractKind } from './contract-pack.js'

export type AdapterFixtureDirection = 'consumes' | 'produces'

export interface AdapterFixtureV1 {
  id: string
  path: string
  kind: ContractKind
  direction: AdapterFixtureDirection
  capabilities: string[]
  expectedStatus?: string
}

export interface AdapterManifestV1 {
  manifestVersion: 1
  protocolVersion: number
  adapter: { name: string; version: string; [key: string]: unknown }
  contractPack: { version: number; fingerprint: ContractFingerprint }
  capabilities: string[]
  fixtures: AdapterFixtureV1[]
  [key: string]: unknown
}

export interface AdapterConformanceCheck {
  id: string
  status: 'passed' | 'failed'
  message: string
}

export interface AdapterConformanceEvidence extends AdapterFixtureV1 {
  status: 'passed' | 'failed'
  issues: string[]
}

export interface AdapterConformanceResultV1 {
  conformanceVersion: 1
  source: 'dsh-reliability-adapter-conformance'
  status: 'passed' | 'failed'
  generatedAt: string
  manifestSource: string
  adapter: AdapterManifestV1['adapter']
  protocol: { declaredVersion: number; runnerVersion: number }
  contractPack: {
    declared: AdapterManifestV1['contractPack']
    runner: { version: number; fingerprint: ContractFingerprint }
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
  }
  checks: AdapterConformanceCheck[]
  evidence: AdapterConformanceEvidence[]
}

export class AdapterManifestValidationError extends ContractValidationError {}

export function validateAdapterManifest(input: unknown, source?: string): AdapterManifestV1
export function runAdapterConformance(
  input: unknown,
  options?: {
    source?: string
    baseDir?: string
    generatedAt?: string
    maxFixtureBytes?: number
  },
): Promise<AdapterConformanceResultV1>
