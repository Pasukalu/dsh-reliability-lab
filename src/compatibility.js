export const COMPATIBILITY_MATRIX_VERSION = 1

function text(value, fallback = 'unknown') {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback
}

function reportCapabilities(report) {
  const capabilities = new Set()
  const source = text(report.source)
  if (source === 'offline-fixture') capabilities.add('offline-fixture')
  if (source === 'dsh-headless') capabilities.add('headless')
  if (source === 'dsh-crash-recovery') capabilities.add('crash-recovery')
  if (source === 'session-audit') capabilities.add('session-audit')
  if (report.replay !== undefined) capabilities.add('llm-replay')
  if (report.sessions !== undefined) capabilities.add('session-jsonl')
  if (report.sessions?.graph !== undefined) capabilities.add('session-graph')
  if ((report.sessions?.sideEffects?.ruleCount ?? 0) > 0) capabilities.add('side-effects')
  if (Array.isArray(report.assertions) && report.assertions.length > 0) capabilities.add('assertions')
  if (Array.isArray(report.infrastructureErrors)) capabilities.add('infrastructure-audit')
  return [...capabilities].sort()
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0
}

/** Shared outcome checks for the report verifier and compatibility aggregation.
 * Older envelopes can omit details, but supplied details must not contradict a pass. */
export function inspectReportOutcome(report) {
  const issues = []
  const summary = record(report.summary) ? report.summary : {}
  for (const key of ['assertions', 'failedAssertions', 'infrastructureErrors']) {
    if (summary[key] !== undefined && !count(summary[key])) {
      issues.push(`summary.${key} must be a non-negative integer`)
    }
  }
  const summaryFailed = count(summary.failedAssertions) ? summary.failedAssertions : null
  const summaryInfrastructure = count(summary.infrastructureErrors) ? summary.infrastructureErrors : null
  let failedAssertions = summaryFailed
  let infrastructureErrors = summaryInfrastructure
  if (report.assertions !== undefined) {
    if (!Array.isArray(report.assertions)) {
      issues.push('assertions must be an array when provided')
    } else {
      for (const [index, assertion] of report.assertions.entries()) {
        if (!record(assertion) || typeof assertion.passed !== 'boolean') {
          issues.push(`assertions[${index}].passed must be a boolean`)
        }
      }
      failedAssertions = report.assertions.filter((assertion) => assertion?.passed === false).length
      if (summaryFailed !== null && failedAssertions !== summaryFailed) {
        issues.push('summary.failedAssertions must equal the number of failed assertions')
      }
      if (count(summary.assertions) && summary.assertions !== report.assertions.length) {
        issues.push('summary.assertions must equal assertions.length')
      }
    }
  }
  if (count(summary.assertions) && summaryFailed !== null && summaryFailed > summary.assertions) {
    issues.push('summary.failedAssertions must not exceed summary.assertions')
  }
  if (report.infrastructureErrors !== undefined) {
    if (!Array.isArray(report.infrastructureErrors)) {
      issues.push('infrastructureErrors must be an array when provided')
    } else {
      infrastructureErrors = report.infrastructureErrors.length
      if (summaryInfrastructure !== null && infrastructureErrors !== summaryInfrastructure) {
        issues.push('summary.infrastructureErrors must equal infrastructureErrors.length')
      }
    }
  }
  if (report.status === 'passed' && (
    failedAssertions > 0 || infrastructureErrors > 0 || summaryFailed > 0 || summaryInfrastructure > 0
  )) {
    issues.push('status "passed" cannot have failed assertions or infrastructureErrors')
  }
  return { issues, failedAssertions, infrastructureErrors }
}

function normalizeReport(report, index, reportFile) {
  if (report === null || typeof report !== 'object' || Array.isArray(report)) {
    throw new TypeError(`reports[${index}] must be an object`)
  }
  const { issues, failedAssertions, infrastructureErrors } = inspectReportOutcome(report)
  if (issues.length > 0) throw new TypeError(`reports[${index}]: ${issues.join('; ')}`)
  const status = ['passed', 'failed'].includes(report.status) ? report.status : 'unknown'
  return {
    index,
    reportFile: reportFile?.trim() ?? null,
    reportSchemaVersion: Number.isSafeInteger(report.schemaVersion) ? report.schemaVersion : null,
    producer: text(report.environment?.producer),
    producerVersion: text(report.environment?.producerVersion),
    harnessVersion: text(report.environment?.harnessVersion),
    harnessVersionSource: text(report.environment?.harnessVersionSource),
    nodeVersion: text(report.environment?.nodeVersion),
    platform: text(report.environment?.platform),
    arch: text(report.environment?.arch),
    source: text(report.source),
    scenario: text(report.scenario?.name, `unnamed-${index + 1}`),
    status,
    failedAssertions,
    infrastructureErrors,
    capabilities: reportCapabilities(report),
  }
}

function cellStatus(reports) {
  if (reports.length === 0) return 'missing'
  const statuses = new Set(reports.map((report) => report.status))
  if (statuses.size === 1 && statuses.has('passed')) return 'passed'
  if (statuses.size === 1 && statuses.has('failed')) return 'failed'
  return 'mixed'
}

/** Fold evidence reports into tested runtime lanes without inferring unobserved compatibility. */
export function buildCompatibilityMatrix(reports, options = {}) {
  if (!Array.isArray(reports) || reports.length === 0) {
    throw new TypeError('reports must be a non-empty array')
  }
  if (options.reportFiles !== undefined && !Array.isArray(options.reportFiles)) {
    throw new TypeError('options.reportFiles must be an array when provided')
  }
  if (options.reportFiles !== undefined && options.reportFiles.length !== reports.length) {
    throw new TypeError('options.reportFiles must contain one entry for each report')
  }
  if (options.reportFiles?.some((file) => typeof file !== 'string' || file.trim() === '')) {
    throw new TypeError('options.reportFiles entries must be non-empty strings')
  }
  if (
    options.generatedAt !== undefined &&
    (typeof options.generatedAt !== 'string' || options.generatedAt.trim() === '')
  ) {
    throw new TypeError('options.generatedAt must be a non-empty string when provided')
  }
  const { expectedScenarios = [] } = options
  if (!Array.isArray(expectedScenarios) ||
    !Array.from(expectedScenarios).every((name) => typeof name === 'string' && name.trim() !== '')) {
    throw new TypeError('options.expectedScenarios must be an array of non-empty scenario names')
  }
  const evidence = reports.map((report, index) => normalizeReport(
    report,
    index,
    options.reportFiles?.[index],
  ))
  return compatibilityMatrixFromEvidence(evidence, { ...options, expectedScenarios })
}

/** Fold already-normalized evidence so contract verification uses the same rules. */
export function compatibilityMatrixFromEvidence(evidence, options = {}) {
  const scenarios = [...new Set([
    ...evidence.map((report) => report.scenario),
    ...(options.expectedScenarios ?? []).map((name) => name.trim()),
  ])].sort()
  const laneGroups = new Map()
  for (const report of evidence) {
    const fields = [report.harnessVersion, report.nodeVersion, report.platform, report.arch]
    const key = JSON.stringify(fields)
    const group = laneGroups.get(key) ?? {
      harnessVersion: report.harnessVersion,
      nodeVersion: report.nodeVersion,
      platform: report.platform,
      arch: report.arch,
      reports: [],
    }
    group.reports.push(report)
    laneGroups.set(key, group)
  }

  const lanes = [...laneGroups.values()].map((group) => {
    const cells = scenarios.map((scenario) => {
      const matching = group.reports.filter((report) => report.scenario === scenario)
      return {
        scenario,
        status: cellStatus(matching),
        reportCount: matching.length,
        sources: [...new Set(matching.map((report) => report.source))].sort(),
        capabilities: [...new Set(matching.flatMap((report) => report.capabilities))].sort(),
        evidence: matching.map((report) => ({
          index: report.index,
          reportFile: report.reportFile,
          status: report.status,
          reportSchemaVersion: report.reportSchemaVersion,
          failedAssertions: report.failedAssertions,
          infrastructureErrors: report.infrastructureErrors,
        })),
      }
    })
    const failed = cells.some((cell) => ['failed', 'mixed'].includes(cell.status))
    const missing = cells.some((cell) => cell.status === 'missing')
    const versionSources = [...new Set(group.reports.map((report) => report.harnessVersionSource))].sort()
    const attributionIssues = []
    if (group.harnessVersion === 'unknown') attributionIssues.push('harness-version')
    if (!versionSources.every((source) => ['declared', 'environment'].includes(source))) {
      attributionIssues.push('harness-version-source')
    }
    if (group.reports.some((report) => report.producer !== 'dsh-reliability-lab')) {
      attributionIssues.push('producer')
    }
    if (group.reports.some((report) => report.producerVersion === 'unknown')) {
      attributionIssues.push('producer-version')
    }
    if (group.nodeVersion === 'unknown') attributionIssues.push('node-version')
    if (group.platform === 'unknown') attributionIssues.push('platform')
    if (group.arch === 'unknown') attributionIssues.push('arch')
    const attributed = attributionIssues.length === 0
    const status = failed ? 'failed' : missing ? 'partial' : attributed ? 'passed' : 'unattributed'
    return {
      id: [group.harnessVersion, group.nodeVersion, group.platform, group.arch].join(' / '),
      harnessVersion: group.harnessVersion,
      harnessVersionSource: versionSources.length === 1 ? versionSources[0] : 'mixed',
      harnessVersionSources: versionSources,
      attributionIssues,
      nodeVersion: group.nodeVersion,
      platform: group.platform,
      arch: group.arch,
      status,
      verified: status === 'passed',
      reportCount: group.reports.length,
      capabilities: [...new Set(group.reports.flatMap((report) => report.capabilities))].sort(),
      cells,
    }
  }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

  const summary = {
    reports: evidence.length,
    scenarios: scenarios.length,
    lanes: lanes.length,
    verifiedLanes: lanes.filter((lane) => lane.status === 'passed').length,
    failedLanes: lanes.filter((lane) => lane.status === 'failed').length,
    partialLanes: lanes.filter((lane) => lane.status === 'partial').length,
    unattributedLanes: lanes.filter((lane) => lane.status === 'unattributed').length,
  }
  return {
    matrixVersion: COMPATIBILITY_MATRIX_VERSION,
    source: 'dsh-reliability-compatibility-matrix',
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    status: summary.failedLanes > 0
      ? 'failed'
      : summary.partialLanes + summary.unattributedLanes > 0 ? 'incomplete' : 'passed',
    summary,
    scenarios,
    lanes,
    evidence,
  }
}
