export interface ToolFaultEffect {
  type: 'timeout' | 'throw'
  durationMs?: number
  message?: string
}

export interface ToolFault {
  id: string
  target: 'tool'
  tool: string
  occurrence: number
  effect: ToolFaultEffect
}

export interface FixtureCall {
  tool: string
  arguments?: Record<string, unknown>
  result?: unknown
  throwMessage?: string
}

export interface ScenarioV1 {
  version: 1
  name: string
  seed: number
  faults: ToolFault[]
  fixture?: { calls: FixtureCall[] }
  assertions: Array<Record<string, unknown> & { type: string }>
}

export interface ReliabilityPluginConfig {
  enabled?: boolean
  scenario?: unknown
  scenarioPath?: string
  reportPath?: string
  reportRoot?: string
  maxDelayMs?: number
  allowWildcard?: boolean
  allowTools?: string[]
}

export const name: 'dsh-reliability-lab'
export const inject: readonly ['tools']
export function apply(ctx: unknown, config?: ReliabilityPluginConfig): void
export function validateScenario(input: unknown, source?: string): ScenarioV1
export function parseScenario(text: string, source?: string): ScenarioV1
export function loadScenario(file: string): Promise<ScenarioV1>
export function loadScenarioSync(file: string): ScenarioV1
export function runScenario(scenario: unknown, options?: { source?: string }): Promise<Record<string, unknown>>
export function writeJsonReport(file: string, report: unknown): Promise<string>

export class ScenarioValidationError extends Error {
  issues: string[]
}

export class InjectedFaultError extends Error {
  code: string
  faultId: string
}

export class FaultController {
  constructor(scenario: ScenarioV1)
  intercept(exec: { name: string; arguments?: unknown; signal?: AbortSignal }, next: () => Promise<unknown>): Promise<unknown>
  snapshot(): Record<string, unknown>
}

export function createFaultController(scenario: ScenarioV1): FaultController
export const faultCodes: Readonly<{ timeout: string; throw: string }>
export const SCENARIO_VERSION: 1
export const REPORT_VERSION: 1
