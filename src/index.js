export { apply, inject, name } from './plugin.js'
export { createFaultController, FaultController, InjectedFaultError, faultCodes } from './fault-controller.js'
export { parseScenario, loadScenario, loadScenarioSync } from './scenario.js'
export { validateScenario, ScenarioValidationError, SCENARIO_VERSION, REPORT_VERSION } from './contracts.js'
export { runScenario } from './runner.js'
export { runHeadlessScenario, runBoundedProcess, buildHeadlessPatch, ProcessLaunchError } from './headless-runner.js'
export { evaluateAssertions } from './assertions.js'
export { writeJsonReport, writeJUnitReport, reportToJUnit } from './report.js'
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
  deriveReplayEntries,
  SessionLogError,
} from './session-log.js'
