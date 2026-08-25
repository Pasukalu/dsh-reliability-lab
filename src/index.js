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
export {
  CONTRACT_PACK_VERSION,
  ADAPTER_PROTOCOL_VERSION,
  ADAPTER_MANIFEST_VERSION,
  ADAPTER_CONFORMANCE_VERSION,
  CONTRACT_KINDS,
  ADAPTER_DIRECTIONS,
  REPORT_STATUSES,
  OFFICIAL_REPORT_SOURCES,
  CAPABILITY_IDS,
  SCENARIO_JSON_SCHEMA,
  REPORT_JSON_SCHEMA,
  MATRIX_JSON_SCHEMA,
  ADAPTER_MANIFEST_JSON_SCHEMA,
  CONTRACT_PACK,
  createContractPack,
  detectContractKind,
  validateReportContract,
  validateMatrixContract,
  validateContractDocument,
  ContractValidationError,
} from './contract-pack.js'
export {
  validateAdapterManifest,
  runAdapterConformance,
  AdapterManifestValidationError,
} from './adapter-conformance.js'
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
