export { apply, inject, name } from './plugin.js'
export { createFaultController, FaultController, InjectedFaultError, faultCodes } from './fault-controller.js'
export { parseScenario, loadScenario, loadScenarioSync } from './scenario.js'
export { validateScenario, ScenarioValidationError, SCENARIO_VERSION, REPORT_VERSION } from './contracts.js'
export { runScenario } from './runner.js'
export { runSessionAuditScenario } from './audit-runner.js'
export {
  runHeadlessScenario,
  runCrashRecoveryScenario,
  runBoundedProcess,
  buildHeadlessPatch,
  buildRecoveryPatch,
  ProcessLaunchError,
} from './headless-runner.js'
export {
  apply as applyRecoveryProbe,
  inject as recoveryProbeInject,
  name as recoveryProbeName,
  recoverPersistedSessions,
} from './recovery-probe.js'
export { evaluateAssertions } from './assertions.js'
export { writeJsonReport, writeJUnitReport, reportToJUnit } from './report.js'
export { reportToHtml, compatibilityMatrixToHtml, writeHtmlReport } from './html-report.js'
export { buildCompatibilityMatrix, COMPATIBILITY_MATRIX_VERSION } from './compatibility.js'
export { PACKAGE_VERSION, reportEnvironment, resolveHarnessVersion } from './version.js'
export {
  buildReplayOverride,
  materializeReplayOverride,
  replayFaultCount,
  replayRetryableCodes,
  LLM_THROW_CODE,
} from './replay.js'
export {
  parseSessionJsonl,
  analyzeSessionLog,
  inspectSessionFile,
  inspectSessionRoot,
  findSessionLogs,
  buildSessionEventTimeline,
  deriveReplayEntries,
  SessionLogError,
} from './session-log.js'
export { analyzeSessionGraph } from './session-graph.js'
export { analyzeSideEffects } from './side-effects.js'
