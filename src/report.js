import { mkdir, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'

async function writeAtomic(file, content) {
  const target = resolve(file)
  await mkdir(dirname(target), { recursive: true })
  const temporary = `${target}.${randomUUID()}.tmp`
  await writeFile(temporary, content, 'utf8')
  await rename(temporary, target)
  return target
}

export async function writeJsonReport(file, report) {
  return writeAtomic(file, `${JSON.stringify(report, null, 2)}\n`)
}

function cleanXml(value) {
  // XML 1.0 Char production: the u flag keeps valid supplementary code points intact.
  return String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu, '\uFFFD')
}

function escapeXml(value) {
  return cleanXml(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

function testcase(name, classname, durationSeconds, failure) {
  const opening = `  <testcase name="${escapeXml(name)}" classname="${escapeXml(classname)}" time="${durationSeconds}">`
  if (!failure) return `${opening}</testcase>`
  return [
    opening,
    `    <failure message="${escapeXml(failure.message)}">${escapeXml(failure.detail)}</failure>`,
    '  </testcase>',
  ].join('\n')
}

/** Render one scenario report as dependency-free JUnit XML for CI systems. */
export function reportToJUnit(report) {
  const assertions = Array.isArray(report.assertions) ? report.assertions : []
  const infrastructureErrors = Array.isArray(report.infrastructureErrors) ? report.infrastructureErrors : []
  const classname = `dsh-reliability-lab.${report.source ?? 'scenario'}`
  const durationSeconds = Math.max(0, Number(report.durationMs ?? 0) / 1000).toFixed(6)
  const cases = assertions.map((assertion) => testcase(
    `${assertion.index + 1}: ${assertion.type}${assertion.effect === undefined ? '' : `[${assertion.effect}]`}`,
    classname,
    durationSeconds,
    assertion.passed ? undefined : { message: assertion.message, detail: JSON.stringify(assertion, null, 2) },
  ))
  cases.push(...infrastructureErrors.map((error, index) => testcase(
    `infrastructure ${index + 1}`,
    classname,
    durationSeconds,
    { message: error.message ?? String(error), detail: JSON.stringify(error, null, 2) },
  )))
  if (cases.length === 0) {
    cases.push(testcase(
      'scenario execution',
      classname,
      durationSeconds,
      report.status === 'passed'
        ? undefined
        : { message: 'scenario failed', detail: JSON.stringify(report.summary ?? {}, null, 2) },
    ))
  } else if (
    report.status !== 'passed' &&
    assertions.every((assertion) => assertion.passed) &&
    infrastructureErrors.length === 0
  ) {
    cases.push(testcase(
      'scenario execution',
      classname,
      durationSeconds,
      { message: 'scenario failed outside assertions', detail: JSON.stringify(report.summary ?? {}, null, 2) },
    ))
  }

  const failures = assertions.filter((assertion) => !assertion.passed).length
    + infrastructureErrors.length
    + (report.status !== 'passed' && assertions.every((assertion) => assertion.passed) && infrastructureErrors.length === 0 ? 1 : 0)
  const phaseProcesses = report.source === 'dsh-crash-recovery'
    ? [report.crash?.process, report.recovery?.process].filter(Boolean)
    : []
  const stdout = phaseProcesses.length > 0
    ? phaseProcesses.map((processResult) => processResult.stdout ?? '').join('')
    : report.process?.stdout ?? JSON.stringify(report.summary ?? {})
  const stderr = phaseProcesses.length > 0
    ? phaseProcesses.map((processResult) => processResult.stderr ?? '').join('')
    : report.process?.stderr ?? ''
  const properties = {
    schemaVersion: report.schemaVersion ?? '',
    source: report.source ?? '',
    producerVersion: report.environment?.producerVersion ?? '',
    harnessVersion: report.environment?.harnessVersion ?? '',
    harnessVersionSource: report.environment?.harnessVersionSource ?? '',
    nodeVersion: report.environment?.nodeVersion ?? '',
    platform: report.environment?.platform ?? '',
    arch: report.environment?.arch ?? '',
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuite name="${escapeXml(report.scenario?.name ?? 'scenario')}" tests="${cases.length}" failures="${failures}" errors="0" time="${durationSeconds}" timestamp="${escapeXml(report.startedAt ?? new Date(0).toISOString())}">`,
    `  <properties>${Object.entries(properties).map(([name, value]) => `<property name="${escapeXml(name)}" value="${escapeXml(value)}"/>`).join('')}</properties>`,
    ...cases,
    `  <system-out>${escapeXml(stdout)}</system-out>`,
    `  <system-err>${escapeXml(stderr)}</system-err>`,
    '</testsuite>',
    '',
  ].join('\n')
}

export async function writeJUnitReport(file, report) {
  return writeAtomic(file, reportToJUnit(report))
}

/** Render payload-free adapter conformance checks as dependency-free JUnit XML. */
export function adapterConformanceToJUnit(result) {
  const checks = Array.isArray(result.checks) ? result.checks : []
  const evidence = Array.isArray(result.evidence) ? result.evidence : []
  const evidenceById = new Map(evidence.map((item) => [item.id, item]))
  const classname = 'dsh-reliability-lab.adapter-conformance'
  const durationSeconds = '0.000000'
  const cases = checks.map((item) => {
    const fixtureId = typeof item.id === 'string' && item.id.startsWith('fixture.')
      ? item.id.slice('fixture.'.length)
      : undefined
    const matchingEvidence = fixtureId === undefined ? undefined : evidenceById.get(fixtureId)
    return testcase(
      item.id,
      classname,
      durationSeconds,
      item.status === 'passed'
        ? undefined
        : {
            message: item.message,
            detail: JSON.stringify({
              check: item,
              ...(matchingEvidence === undefined ? {} : { evidence: matchingEvidence }),
            }, null, 2),
          },
    )
  })
  const failures = checks.filter((item) => item.status === 'failed').length
  const properties = {
    conformanceVersion: result.conformanceVersion ?? '',
    source: result.source ?? '',
    manifestSource: result.manifestSource ?? '',
    protocolDeclaredVersion: result.protocol?.declaredVersion ?? '',
    protocolRunnerVersion: result.protocol?.runnerVersion ?? '',
    contractPackDeclaredVersion: result.contractPack?.declared?.version ?? '',
    contractPackDeclaredFingerprint: result.contractPack?.declared?.fingerprint?.value ?? '',
    contractPackRunnerVersion: result.contractPack?.runner?.version ?? '',
    contractPackRunnerFingerprint: result.contractPack?.runner?.fingerprint?.value ?? '',
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuite name="${escapeXml(`${result.adapter?.name ?? 'adapter'}@${result.adapter?.version ?? 'unknown'}`)}" tests="${cases.length}" failures="${failures}" errors="0" time="${durationSeconds}" timestamp="${escapeXml(result.generatedAt ?? new Date(0).toISOString())}">`,
    `  <properties>${Object.entries(properties).map(([name, value]) => `<property name="${escapeXml(name)}" value="${escapeXml(value)}"/>`).join('')}</properties>`,
    ...cases,
    `  <system-out>${escapeXml(JSON.stringify(result.summary ?? {}))}</system-out>`,
    '  <system-err></system-err>',
    '</testsuite>',
    '',
  ].join('\n')
}

export async function writeAdapterConformanceJUnit(file, result) {
  return writeAtomic(file, adapterConformanceToJUnit(result))
}
