import type { AdapterConformanceResultV1 } from './contract-pack.js'

export * from './contract-pack.js'
export { runAdapterConformance } from './adapter-conformance.js'

export interface ToolFaultEffect {
  type: 'timeout' | 'throw'
  durationMs?: number
  message?: string
}

export interface LlmThrowEffect {
  type: 'throw'
  message?: string
  code?: string
  chunks?: Array<Record<string, unknown> & { type: string }>
}

export interface LlmHangEffect {
  type: 'hang'
  readyFile?: string
}

export interface ToolFault {
  id: string
  target: 'tool'
  tool: string
  occurrence: number
  effect: ToolFaultEffect
}

export interface LlmFault {
  id: string
  target: 'llm'
  occurrence: number
  effect: LlmThrowEffect | LlmHangEffect
}

export interface FixtureCall {
  tool: string
  arguments?: Record<string, unknown>
  result?: unknown
  throwMessage?: string
}

export interface HostedRuntimeBase {
  task: string
  command: string
  commandArgs: string[]
  launcherArgs: string[]
  profile: string
  timeoutMs: number
  killGraceMs: number
  maxOutputBytes: number
  permissionMode: 'read-only' | 'workspace-write'
  homeTemplate?: string
  workspaceTemplate?: string
  env: Record<string, string>
}

export interface HeadlessRuntime extends HostedRuntimeBase {
  mode: 'headless'
}

export interface CrashRecoveryRuntime extends HostedRuntimeBase {
  mode: 'crash-recovery'
  crashFaultId: string
  crashDelayMs: number
  recoveryTimeoutMs: number
}

export interface ReplayConfig {
  fixture: string
  mode: 'insert' | 'patch'
  provider: string
  model: string
  paceMs: number
}

export interface SessionAuditConfig {
  sessionRoot: string
}

export interface SideEffectRule {
  id: string
  tool: string
  source?: 'native' | 'code' | 'all'
  keyPaths?: string[]
}

export interface ScenarioV1 {
  version: 1
  name: string
  seed: number
  harnessVersion?: string
  faults: Array<ToolFault | LlmFault>
  fixture?: { calls: FixtureCall[] }
  runtime?: HeadlessRuntime | CrashRecoveryRuntime
  replay?: ReplayConfig
  audit?: SessionAuditConfig
  sideEffects?: SideEffectRule[]
  assertions: Array<Record<string, unknown> & { type: string }>
}

export interface EvidenceEnvironment {
  producer: 'dsh-reliability-lab'
  producerVersion: string
  harnessVersion: string
  harnessVersionSource: 'declared' | 'environment' | 'unknown'
  nodeVersion: string
  platform: string
  arch: string
}

export interface SessionEventTimelineRow {
  index: number
  sessionId: string
  sessionOrigin: 'subagent' | 'root-or-fork'
  delegationDepth: number | null
  file: string
  seq: number
  time: number | null
  type: string
  turn: number | null
  step: number | null
  relativeTimeMs: number | null
}

export interface CompatibilityEvidence {
  index: number
  reportFile: string | null
  reportSchemaVersion: number | null
  producer: string
  producerVersion: string
  harnessVersion: string
  harnessVersionSource: string
  nodeVersion: string
  platform: string
  arch: string
  source: string
  scenario: string
  status: 'passed' | 'failed' | 'unknown'
  failedAssertions: number | null
  infrastructureErrors: number | null
  capabilities: string[]
}

export interface CompatibilityMatrixCell {
  scenario: string
  status: 'passed' | 'failed' | 'mixed' | 'missing'
  reportCount: number
  sources: string[]
  capabilities: string[]
  evidence: Array<Pick<
    CompatibilityEvidence,
    'index' | 'reportFile' | 'status' | 'reportSchemaVersion' | 'failedAssertions' | 'infrastructureErrors'
  >>
}

export interface CompatibilityLane {
  id: string
  harnessVersion: string
  harnessVersionSource: string
  harnessVersionSources: string[]
  attributionIssues: Array<'harness-version' | 'harness-version-source' | 'producer' | 'producer-version' | 'node-version' | 'platform' | 'arch'>
  nodeVersion: string
  platform: string
  arch: string
  status: 'passed' | 'failed' | 'partial' | 'unattributed'
  verified: boolean
  reportCount: number
  capabilities: string[]
  cells: CompatibilityMatrixCell[]
}

export interface CompatibilityMatrix {
  matrixVersion: 1
  source: 'dsh-reliability-compatibility-matrix'
  generatedAt: string
  status: 'passed' | 'failed' | 'incomplete'
  summary: {
    reports: number
    scenarios: number
    lanes: number
    verifiedLanes: number
    failedLanes: number
    partialLanes: number
    unattributedLanes: number
  }
  scenarios: string[]
  lanes: CompatibilityLane[]
  evidence: CompatibilityEvidence[]
}

export interface HtmlReportOptions {
  includeRawJson?: boolean
  maxTimelineEvents?: number
}

export interface SessionGraphAnalysis {
  nodeCount: number
  rootCount: number
  edgeCount: number
  resolvedEdgeCount: number
  subagentCount: number
  orphanCount: number
  duplicateIdCount: number
  cycleCount: number
  maxDepth: number
  depthMismatchCount: number
  depthConsistent: boolean
  valid: boolean
  nodes: Array<Record<string, unknown>>
  edges: Array<Record<string, unknown>>
  orphans: Array<Record<string, unknown>>
  duplicateIds: string[]
  cycles: string[][]
  depthMismatches: Array<Record<string, unknown>>
  headerIssues: Array<Record<string, unknown>>
}

export interface SideEffectSummary {
  executionCount: number
  succeededCount: number
  failedCount: number
  unsettledCount: number
  uniqueKeyCount: number
  missingKeyCount: number
  invalidArgumentCount: number
  duplicateAttemptCount: number
  duplicateSuccessCount: number
  atMostOnce: boolean
  successfulAtMostOnce: boolean
}

export interface SideEffectLedger {
  id: string
  tool: string
  source: 'native' | 'code' | 'all'
  keyPaths: string[]
  summary: SideEffectSummary
  keys: Array<Record<string, unknown>>
  unkeyedCalls: Array<Record<string, unknown>>
}

export interface SideEffectAnalysis {
  ruleCount: number
  executionCount: number
  duplicateAttemptCount: number
  duplicateSuccessCount: number
  byId: Record<string, SideEffectLedger>
}

export type ReplayEntry =
  | { kind: 'chunks'; chunks: Array<Record<string, unknown> & { type: string }> }
  | { kind: 'throw'; chunks: Array<Record<string, unknown> & { type: string }>; message: string; code: string }
  | { kind: 'hang'; readyFile?: string }

export type ReplayOverride = ReplayEntry[] | {
  patches: Array<{ at: number; entry: ReplayEntry }>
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

export interface ProcessResult {
  command: string
  args: string[]
  exitCode: number | null
  signal: string | null
  timedOut: boolean
  outputLimitExceeded: boolean
  terminationReason: 'timeout' | 'output-limit' | 'ready-file' | null
  readyObserved: boolean
  stdout: string
  stderr: string
  capturedBytes: number
  durationMs: number
}

export const name: 'dsh-reliability-lab'
export const inject: readonly ['tools']
export function apply(ctx: unknown, config?: ReliabilityPluginConfig): void
export function validateScenario(input: unknown, source?: string): ScenarioV1
export function parseScenario(text: string, source?: string): ScenarioV1
export function loadScenario(file: string): Promise<ScenarioV1>
export function loadScenarioSync(file: string): ScenarioV1
export function runScenario(
  scenario: unknown,
  options?: { source?: string; runRoot?: string; harnessVersion?: string },
): Promise<Record<string, unknown>>
export function runSessionAuditScenario(
  scenario: unknown,
  options?: { source?: string; harnessVersion?: string },
): Promise<Record<string, unknown>>
export function runHeadlessScenario(
  scenario: unknown,
  options?: { source?: string; runRoot?: string; harnessVersion?: string },
): Promise<Record<string, unknown>>
export function runCrashRecoveryScenario(
  scenario: unknown,
  options?: { source?: string; runRoot?: string; harnessVersion?: string },
): Promise<Record<string, unknown>>
export function runBoundedProcess(
  command: string,
  args: string[],
  options: {
    cwd: string
    env: Record<string, string | undefined>
    timeoutMs: number
    killGraceMs: number
    maxOutputBytes: number
    readyFile?: string
    readyKillDelayMs?: number
    readyPollMs?: number
  },
): Promise<ProcessResult>
export function buildHeadlessPatch(options: Record<string, unknown>): string
export function buildRecoveryPatch(options: { sessionRoot: string; recoveryReport: string }): string
export const recoveryProbeName: 'dsh-rel-recovery-probe'
export const recoveryProbeInject: readonly ['sessionPersistence']
export function applyRecoveryProbe(ctx: { get(name: string): any }, config?: RecoveryProbeConfig): void
export function recoverPersistedSessions(
  ctx: { get(name: string): any },
  config?: RecoveryProbeConfig,
): Promise<Record<string, unknown>>
export interface RecoveryProbeConfig {
  reportPath: string
  reportRoot?: string
  requireSessions?: boolean
}
export function writeJsonReport(file: string, report: unknown): Promise<string>
export function reportToJUnit(report: Record<string, unknown>): string
export function writeJUnitReport(file: string, report: Record<string, unknown>): Promise<string>
export function adapterConformanceToJUnit(result: AdapterConformanceResultV1): string
export function writeAdapterConformanceJUnit(
  file: string,
  result: AdapterConformanceResultV1,
): Promise<string>
export function reportToHtml(report: Record<string, unknown>, options?: HtmlReportOptions): string
export function compatibilityMatrixToHtml(matrix: CompatibilityMatrix, options?: HtmlReportOptions): string
export function writeHtmlReport(file: string, html: string): Promise<string>
export function buildCompatibilityMatrix(
  reports: Array<Record<string, unknown>>,
  options?: { reportFiles?: string[]; generatedAt?: string; expectedScenarios?: string[] },
): CompatibilityMatrix
export const COMPATIBILITY_MATRIX_VERSION: 1
export const PACKAGE_VERSION: '0.7.0-alpha.0'
export function reportEnvironment(declaredHarnessVersion?: string): EvidenceEnvironment
export function resolveHarnessVersion(
  scenarioVersion?: string,
  overrideVersion?: string,
): string | undefined
export function buildReplayOverride(
  scenario: unknown,
  options?: { source?: string; mode?: 'insert' | 'patch'; derivedEntries?: ReplayEntry[]; readyRoot?: string },
): ReplayOverride
export function materializeReplayOverride(
  scenario: unknown,
  options?: { source?: string; mode?: 'insert' | 'patch'; readyRoot?: string },
): Promise<ReplayOverride>
export function replayFaultCount(override: ReplayOverride): number
export function replayRetryableCodes(scenario: unknown): string[]
export const LLM_THROW_CODE: 'RELIABILITY_INJECTED_LLM_THROW'
export function parseSessionJsonl(text: string, source?: string, options?: { allowProjected?: boolean }): {
  header: Record<string, unknown>
  events: Array<Record<string, unknown>>
}
export function analyzeSessionLog(input: string | Record<string, unknown>, source?: string): Record<string, unknown>
export function inspectSessionFile(file: string): Promise<Record<string, unknown>>
export function inspectSessionRoot(
  root: string,
  options?: { sideEffects?: SideEffectRule[] },
): Promise<Record<string, unknown>>
export function findSessionLogs(root: string): Promise<string[]>
export function buildSessionEventTimeline(
  sessions: Array<{
    file: string
    header?: { id?: unknown; origin?: unknown; delegationDepth?: unknown }
    events: Array<{
      seq: number
      time?: number
      type: string
      data?: { turn?: unknown; step?: unknown; [key: string]: unknown }
    }>
  }>,
): SessionEventTimelineRow[]
export function deriveReplayEntries(input: string | Record<string, unknown>, source?: string): ReplayEntry[]
export function analyzeSessionGraph(
  sessions: Array<{ file: string; header?: Record<string, unknown> }>,
): SessionGraphAnalysis
export function analyzeSideEffects(
  sessions: Array<{
    file: string
    header?: Record<string, unknown>
    events: Array<Record<string, unknown>>
  }>,
  rules?: SideEffectRule[],
): SideEffectAnalysis

export class ScenarioValidationError extends Error {
  issues: string[]
}

export class SessionLogError extends Error {
  source: string
}

export class ProcessLaunchError extends Error {
  command: string
  cause: unknown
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
export const REPORT_VERSION: 5
