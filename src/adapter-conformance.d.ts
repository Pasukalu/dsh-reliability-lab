import type { AdapterConformanceResultV1 } from './contract-pack.js'

export {
  AdapterManifestValidationError,
  validateAdapterConformanceResult,
  validateAdapterManifest,
} from './contract-pack.js'
export type {
  AdapterConformanceCheck,
  AdapterConformanceEvidence,
  AdapterConformanceResultV1,
  AdapterFixtureDirection,
  AdapterFixtureV1,
  AdapterManifestV1,
} from './contract-pack.js'

export function runAdapterConformance(
  input: unknown,
  options?: {
    source?: string
    baseDir?: string
    generatedAt?: string
    maxFixtureBytes?: number
  },
): Promise<AdapterConformanceResultV1>
