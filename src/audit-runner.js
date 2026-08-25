import { performance } from 'node:perf_hooks'
import { evaluateAssertions } from './assertions.js'
import { REPORT_VERSION, validateScenario } from './contracts.js'
import { resolveScenarioFile } from './replay.js'
import { inspectSessionRoot } from './session-log.js'
import { reportEnvironment, resolveHarnessVersion } from './version.js'

function effectiveAuditAssertions(scenario) {
  const assertions = structuredClone(scenario.assertions)
  const defaults = [
    { type: 'session.count', min: 1, implicit: true },
    { type: 'session.sequenceContiguous', equals: true, implicit: true },
    { type: 'session.openTurnCount', equals: 0, implicit: true },
    { type: 'session.graph.valid', equals: true, implicit: true },
  ]
  for (const assertion of defaults) {
    if (!assertions.some((candidate) => candidate.type === assertion.type)) assertions.push(assertion)
  }
  return assertions
}

function collectInfrastructureErrors(sessions) {
  const errors = sessions.parseErrors.map((error) => ({ kind: 'session-parse', ...error }))
  for (const session of sessions.sessions) {
    errors.push(...session.structuralViolations.map((message) => ({
      kind: 'session-structure',
      file: session.file,
      message,
    })))
  }
  return errors
}

/** Audit an existing raw DSH session tree without launching Harness or invoking tools. */
export async function runSessionAuditScenario(input, options = {}) {
  const source = options.source ?? 'scenario'
  const scenario = validateScenario(input, source)
  const harnessVersion = resolveHarnessVersion(scenario.harnessVersion, options.harnessVersion)
  if (scenario.audit === undefined) throw new Error('session audit requires audit.sessionRoot')

  const startedAt = new Date()
  const monotonicStart = performance.now()
  const sessionRoot = resolveScenarioFile(source, scenario.audit.sessionRoot)
  const sessions = await inspectSessionRoot(sessionRoot, { sideEffects: scenario.sideEffects })
  const infrastructureErrors = collectInfrastructureErrors(sessions)
  const facts = {
    callsByTool: {},
    injectedFaults: [],
    errorCount: 0,
    replayPatchCount: 0,
    sessions,
  }
  const assertions = evaluateAssertions(effectiveAuditAssertions(scenario), facts)
  const passed = infrastructureErrors.length === 0 && assertions.every((assertion) => assertion.passed)
  const finishedAt = new Date()

  return {
    schemaVersion: REPORT_VERSION,
    source: 'session-audit',
    scenario: { name: scenario.name, version: scenario.version, seed: scenario.seed },
    status: passed ? 'passed' : 'failed',
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: Math.round((performance.now() - monotonicStart) * 1000) / 1000,
    environment: reportEnvironment(harnessVersion),
    summary: {
      sessions: sessions.count,
      parsedSessions: sessions.parsedCount,
      events: sessions.eventCount,
      graphRoots: sessions.graph.rootCount,
      graphEdges: sessions.graph.edgeCount,
      subagents: sessions.graph.subagentCount,
      graphValid: sessions.graph.valid,
      sideEffectRules: sessions.sideEffects.ruleCount,
      sideEffectExecutions: sessions.sideEffects.executionCount,
      duplicateSideEffectAttempts: sessions.sideEffects.duplicateAttemptCount,
      duplicateSideEffectSuccesses: sessions.sideEffects.duplicateSuccessCount,
      assertions: assertions.length,
      failedAssertions: assertions.filter((assertion) => !assertion.passed).length,
      infrastructureErrors: infrastructureErrors.length,
    },
    sessions,
    assertions,
    infrastructureErrors,
    artifacts: { sessionRoot },
  }
}
