import { REPORT_VERSION, validateScenario } from './contracts.js'
import { evaluateAssertions } from './assertions.js'
import { createFaultController, faultCodes } from './fault-controller.js'
import { runCrashRecoveryScenario, runHeadlessScenario } from './headless-runner.js'
import { runSessionAuditScenario } from './audit-runner.js'
import { reportEnvironment, resolveHarnessVersion } from './version.js'

function textResult(text, isError = false, code) {
  const result = {
    content: [{ type: 'text', text }],
    isError,
  }
  if (code) {
    result.error = { message: text, info: { name: 'FixtureError', code } }
  }
  return result
}

function normalizeFixtureResult(call) {
  if (call.throwMessage !== undefined) throw new Error(String(call.throwMessage))
  if (call.result === undefined) return textResult(`fixture completed ${call.tool}`)
  if (typeof call.result === 'string') return textResult(call.result)
  if (call.result && Array.isArray(call.result.content)) return structuredClone(call.result)
  if (call.result && typeof call.result === 'object') {
    const text = String(call.result.text ?? `fixture completed ${call.tool}`)
    return textResult(text, Boolean(call.result.isError), call.result.code)
  }
  return textResult(String(call.result))
}

function thrownResult(error) {
  const message = error instanceof Error ? error.message : String(error)
  const code = error?.code ?? faultCodes.throw
  return textResult(`Error: ${message}`, true, code)
}

/** Run a deterministic, keyless Scenario v1 fixture through the fault controller. */
export async function runScenario(input, options = {}) {
  const scenario = validateScenario(input, options.source ?? 'scenario')
  const harnessVersion = resolveHarnessVersion(scenario.harnessVersion, options.harnessVersion)
  if (scenario.audit !== undefined) {
    return runSessionAuditScenario(scenario, options)
  }
  if (scenario.runtime?.mode === 'headless') {
    return runHeadlessScenario(scenario, options)
  }
  if (scenario.runtime?.mode === 'crash-recovery') {
    return runCrashRecoveryScenario(scenario, options)
  }
  if (!scenario.fixture || !Array.isArray(scenario.fixture.calls)) {
    throw new Error('offline run requires fixture.calls; DSH-hosted runs use the plugin directly')
  }

  const startedAt = new Date()
  const monotonicStart = performance.now()
  const controller = createFaultController(scenario)
  const results = []

  for (const [index, call] of scenario.fixture.calls.entries()) {
    const abortController = new AbortController()
    try {
      const result = await controller.intercept(
        {
          name: call.tool,
          arguments: call.arguments ?? {},
          signal: abortController.signal,
        },
        async () => normalizeFixtureResult(call),
      )
      results.push({ index, tool: call.tool, result })
    } catch (error) {
      results.push({ index, tool: call.tool, result: thrownResult(error) })
    }
  }

  const snapshot = controller.snapshot()
  const facts = {
    callsByTool: snapshot.callsByTool,
    injectedFaults: snapshot.injectedFaults,
    errorCount: results.filter((item) => item.result.isError).length,
    replayPatchCount: 0,
  }
  const assertions = evaluateAssertions(scenario.assertions, facts)
  const passed = assertions.every((assertion) => assertion.passed)
  const finishedAt = new Date()

  return {
    schemaVersion: REPORT_VERSION,
    source: 'offline-fixture',
    scenario: {
      name: scenario.name,
      version: scenario.version,
      seed: scenario.seed,
    },
    status: passed ? 'passed' : 'failed',
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: Math.round((performance.now() - monotonicStart) * 1000) / 1000,
    environment: reportEnvironment(harnessVersion),
    summary: {
      calls: results.length,
      injectedFaults: snapshot.injectedFaults.length,
      errorResults: facts.errorCount,
      assertions: assertions.length,
      failedAssertions: assertions.filter((assertion) => !assertion.passed).length,
    },
    calls: results,
    faults: snapshot.injectedFaults,
    timeline: snapshot.events,
    assertions,
  }
}
