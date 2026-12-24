#!/usr/bin/env node

import { readFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { loadScenario } from './scenario.js'
import { runScenario } from './runner.js'
import { writeAdapterConformanceJUnit, writeJsonReport, writeJUnitReport } from './report.js'
import { ScenarioValidationError } from './contracts.js'
import { materializeReplayOverride, replayFaultCount, resolveScenarioFile } from './replay.js'
import { findSessionLogs, inspectSessionFile } from './session-log.js'
import { buildCompatibilityMatrix } from './compatibility.js'
import { compatibilityMatrixToHtml, reportToHtml, writeHtmlReport } from './html-report.js'
import {
  ContractValidationError,
  createContractPack,
  validateContractDocument,
} from './contract-pack.js'
import {
  AdapterManifestValidationError,
  runAdapterConformance,
} from './adapter-conformance.js'
import { PACKAGE_VERSION } from './version.js'
import { checkArtifactPaths } from './artifact-paths.js'

const VERSION = PACKAGE_VERSION

function help() {
  return `dsh-rel ${VERSION}

Usage:
  dsh-rel contracts [--output <contract-pack.json>]
  dsh-rel verify <document.json>
                 [--kind <auto|scenario|report|matrix|adapter-manifest|adapter-conformance>]
  dsh-rel conformance <adapter-manifest.json> [--output <result.json>]
                      [--junit <result.xml>]
  dsh-rel validate <scenario.yaml>
  dsh-rel run <scenario.yaml> [--output <report.json>] [--junit <report.xml>]
              [--html <report.html>] [--harness-version <version>]
              [--run-root <empty-directory>] [--no-write]
  dsh-rel html <report.json> [--output <report.html>]
  dsh-rel matrix <report.json>... [--output <matrix.json>] [--html <matrix.html>]
                 [--expect-scenario <name>]... [--require-complete]
  dsh-rel replay-override <scenario.yaml> [--output <replay.override.json>]
  dsh-rel inspect-session <session.jsonl> [--output <inspection.json>]
  dsh-rel --version

Commands:
  contracts  Export versioned JSON Schemas, adapter capabilities, and a stable fingerprint.
  verify     Detect and validate a core contract, adapter manifest, or conformance result JSON.
  conformance
             Check an adapter manifest and confined JSON fixtures without executing adapter code.
  validate   Parse and validate a Scenario v1 document.
  run        Execute a fixture, session audit, or isolated DSH Headless/recovery scenario.
  html       Render one self-contained, script-free HTML evidence timeline.
  matrix     Aggregate observed reports into a version/platform/scenario matrix.
  replay-override
             Materialize an official dsh-llm-replay sidecar.
  inspect-session
             Audit an uncompressed, unpacked DSH session JSONL artifact.
`
}

function slug(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'scenario'
}

function option(args, name) {
  const index = args.indexOf(name)
  if (index === -1) return undefined
  if (index === args.length - 1) throw new Error(`${name} requires a value`)
  return args[index + 1]
}

function positionalFiles(args) {
  const takesValue = new Set([
    '--output', '--junit', '--html', '--run-root', '--harness-version', '--kind',
  ])
  const files = []
  for (let index = 1; index < args.length; index += 1) {
    const value = args[index]
    if (takesValue.has(value)) {
      index += 1
      continue
    }
    if (!value.startsWith('--')) files.push(value)
  }
  return files
}

function replayInputs(scenarioFile, scenario) {
  return [
    scenarioFile,
    ...(scenario.replay === undefined ? [] : [resolveScenarioFile(scenarioFile, scenario.replay.fixture)]),
  ]
}

async function checkScenarioArtifactPaths(scenarioFile, scenario, destinations) {
  if (Object.values(destinations).every((file) => file === undefined)) return
  const inputs = replayInputs(scenarioFile, scenario)
  const inputDirectories = []
  if (scenario.audit !== undefined) {
    const root = resolveScenarioFile(scenarioFile, scenario.audit.sessionRoot)
    inputDirectories.push(root)
    for (const log of await findSessionLogs(root)) inputs.push(log)
  }
  for (const template of [scenario.runtime?.homeTemplate, scenario.runtime?.workspaceTemplate]) {
    if (template !== undefined) inputDirectories.push(resolveScenarioFile(scenarioFile, template))
  }
  await checkArtifactPaths(inputs, destinations, inputDirectories)
}

function siblingHtml(file) {
  const target = resolve(file)
  return join(dirname(target), `${basename(target, extname(target))}.html`)
}

async function readJson(file, label) {
  const target = resolve(file)
  try {
    return JSON.parse(await readFile(target, 'utf8'))
  } catch (error) {
    throw new Error(`invalid ${label} ${target}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export async function main(argv = process.argv.slice(2)) {
  if (argv.length === 0 || argv.includes('--help') || argv[0] === 'help') {
    console.log(help())
    return 0
  }
  if (argv.includes('--version')) {
    console.log(VERSION)
    return 0
  }

  const [command, file] = argv
  if (![
    'contracts',
    'verify',
    'conformance',
    'validate',
    'run',
    'html',
    'matrix',
    'replay-override',
    'inspect-session',
  ].includes(command)) {
    throw new Error(`unknown command ${JSON.stringify(command)}`)
  }

  if (command === 'contracts') {
    if (positionalFiles(argv).length > 0) throw new Error('contracts does not accept an input file')
    const pack = createContractPack()
    const outputFile = option(argv, '--output')
    if (outputFile) {
      const target = await writeJsonReport(outputFile, pack)
      console.log(`contracts=${target}`)
      console.log(`fingerprint=sha256:${pack.fingerprint.value}`)
    } else {
      console.log(JSON.stringify(pack, null, 2))
    }
    return 0
  }

  if (command !== 'matrix' && (!file || file.startsWith('--'))) {
    const input = command === 'verify'
      ? 'one JSON contract document'
      : command === 'conformance'
        ? 'one adapter manifest'
      : ['html', 'matrix'].includes(command)
      ? 'at least one JSON report'
      : command === 'inspect-session' ? 'a session JSONL file' : 'a scenario file'
    throw new Error(`${command} requires ${input}`)
  }

  if (command === 'verify') {
    const files = positionalFiles(argv)
    if (files.length !== 1) throw new Error('verify requires exactly one JSON contract document')
    const documentFile = resolve(file)
    const document = await readJson(documentFile, 'JSON contract document')
    const result = validateContractDocument(document, option(argv, '--kind') ?? 'auto', documentFile)
    const discriminator = {
      scenario: `version=${result.document.version}`,
      report: `schemaVersion=${result.document.schemaVersion}`,
      matrix: `matrixVersion=${result.document.matrixVersion}`,
      'adapter-manifest': `manifestVersion=${result.document.manifestVersion}`,
      'adapter-conformance': `conformanceVersion=${result.document.conformanceVersion}`,
    }[result.kind]
    console.log(`valid ${result.kind} contract: ${discriminator}`)
    return 0
  }

  if (command === 'conformance') {
    const files = positionalFiles(argv)
    if (files.length !== 1) throw new Error('conformance requires exactly one adapter manifest')
    const manifestFile = resolve(file)
    let manifest
    try {
      manifest = await readJson(manifestFile, 'adapter manifest')
    } catch (error) {
      throw new AdapterManifestValidationError(
        [error instanceof Error ? error.message : String(error)],
        manifestFile,
      )
    }
    const result = await runAdapterConformance(manifest, { source: manifestFile })
    const outputFile = option(argv, '--output') ?? join(
      process.cwd(),
      '.dsh-rel',
      'conformance',
      `${slug(result.adapter.name)}-${Date.now()}.json`,
    )
    const junitFile = option(argv, '--junit')
    const fixtureFiles = result.evidence.map((fixture) => resolve(dirname(manifestFile), fixture.path))
    await checkArtifactPaths([manifestFile, ...fixtureFiles], { '--output': outputFile, '--junit': junitFile })
    const output = await writeJsonReport(outputFile, result)
    const junit = junitFile ? await writeAdapterConformanceJUnit(junitFile, result) : undefined
    console.log(
      `${result.status === 'passed' ? 'PASS' : 'FAIL'} ` +
      `${result.adapter.name}@${result.adapter.version} ` +
      `checks=${result.summary.passedChecks}/${result.summary.checks} ` +
      `fixtures=${result.summary.passedFixtures}/${result.summary.fixtures}`,
    )
    console.log(`conformance=${output}`)
    if (junit) console.log(`junit=${junit}`)
    return result.status === 'passed' ? 0 : 1
  }

  if (command === 'html') {
    const reportFile = resolve(file)
    const report = await readJson(reportFile, 'JSON report')
    const outputFile = option(argv, '--output') ?? siblingHtml(reportFile)
    await checkArtifactPaths([reportFile], { '--output': outputFile })
    const target = await writeHtmlReport(outputFile, reportToHtml(report))
    console.log(`html=${target}`)
    return 0
  }

  if (command === 'matrix') {
    const { values, positionals } = parseArgs({
      args: argv.slice(1),
      allowPositionals: true,
      options: {
        output: { type: 'string' },
        html: { type: 'string' },
        'expect-scenario': { type: 'string', multiple: true },
        'require-complete': { type: 'boolean' },
      },
    })
    const reportFiles = positionals.map((reportFile) => resolve(reportFile))
    if (reportFiles.length === 0) throw new Error('matrix requires at least one JSON report')
    const reports = await Promise.all(reportFiles.map((reportFile) => readJson(reportFile, 'JSON report')))
    const matrix = buildCompatibilityMatrix(reports, { reportFiles, expectedScenarios: values['expect-scenario'] })
    const outputFile = values.output ?? join(
      process.cwd(),
      '.dsh-rel',
      'compatibility',
      `matrix-${Date.now()}.json`,
    )
    const htmlFile = values.html
    await checkArtifactPaths(reportFiles, { '--output': outputFile, '--html': htmlFile })
    const output = await writeJsonReport(outputFile, matrix)
    const html = htmlFile === undefined
      ? undefined
      : await writeHtmlReport(htmlFile, compatibilityMatrixToHtml(matrix))
    console.log(
      `matrix lanes=${matrix.summary.lanes} verified=${matrix.summary.verifiedLanes} ` +
      `failed=${matrix.summary.failedLanes} partial=${matrix.summary.partialLanes} ` +
      `unattributed=${matrix.summary.unattributedLanes}`,
    )
    console.log(`matrix=${output}`)
    if (html) console.log(`html=${html}`)
    const incomplete = matrix.summary.partialLanes + matrix.summary.unattributedLanes
    return matrix.summary.failedLanes > 0 || (values['require-complete'] && incomplete > 0) ? 1 : 0
  }

  if (command === 'inspect-session') {
    const inspection = await inspectSessionFile(resolve(file))
    const outputFile = option(argv, '--output')
    if (outputFile) {
      await checkArtifactPaths([file], { '--output': outputFile })
      const target = await writeJsonReport(outputFile, inspection)
      console.log(`inspection=${target}`)
    } else {
      console.log(JSON.stringify(inspection, null, 2))
    }
    return inspection.sequenceContiguous && inspection.openTurnCount === 0 && inspection.structuralViolations.length === 0
      ? 0
      : 1
  }

  const scenarioFile = resolve(file)
  const scenario = await loadScenario(scenarioFile)
  if (command === 'validate') {
    console.log(`valid Scenario v${scenario.version}: ${scenario.name}`)
    return 0
  }

  if (command === 'replay-override') {
    const outputFile = option(argv, '--output') ?? join(
      process.cwd(),
      '.dsh-rel',
      'replay',
      `${slug(scenario.name)}.override.json`,
    )
    await checkArtifactPaths(replayInputs(scenarioFile, scenario), { '--output': outputFile })
    const replay = await materializeReplayOverride(scenario, { source: scenarioFile })
    const target = await writeJsonReport(outputFile, replay)
    console.log(`replay=${target}`)
    console.log(`injectedEntries=${replayFaultCount(replay)}`)
    return 0
  }

  const runRoot = scenario.runtime !== undefined
    ? option(argv, '--run-root') ?? join(
      process.cwd(),
      '.dsh-rel',
      'runs',
      `${slug(scenario.name)}-${Date.now()}-${process.pid}`,
    )
    : undefined
  const outputFile = argv.includes('--no-write') ? undefined : option(argv, '--output') ?? join(
    process.cwd(),
    '.dsh-rel',
    'results',
    `${slug(scenario.name)}-${Date.now()}.json`,
  )
  const junitFile = option(argv, '--junit')
  const htmlFile = option(argv, '--html')
  await checkScenarioArtifactPaths(scenarioFile, scenario, {
    '--output': outputFile,
    '--junit': junitFile,
    '--html': htmlFile,
    '--run-root': runRoot,
  })
  const report = await runScenario(scenario, {
    source: scenarioFile,
    runRoot,
    harnessVersion: option(argv, '--harness-version'),
  })
  const output = outputFile === undefined ? undefined : await writeJsonReport(outputFile, report)
  const junit = junitFile ? await writeJUnitReport(junitFile, report) : undefined
  const html = htmlFile ? await writeHtmlReport(htmlFile, reportToHtml(report)) : undefined

  const result = report.status === 'passed' ? 'PASS' : 'FAIL'
  console.log(`${result} ${scenario.name}`)
  if (report.source === 'dsh-headless') {
    console.log(
      `exit=${String(report.process.exitCode)} sessions=${report.summary.sessions} ` +
      `events=${report.summary.events} replayFaults=${report.summary.replayFaults} ` +
      `failedAssertions=${report.summary.failedAssertions}`,
    )
    console.log(`runRoot=${report.artifacts.runRoot}`)
  } else if (report.source === 'dsh-crash-recovery') {
    console.log(
      `crashExit=${String(report.crash.process.exitCode)} ` +
      `recoveryExit=${String(report.recovery.process.exitCode)} ` +
      `beforeOpen=${report.summary.crashOpenTurns} interrupted=${report.summary.interruptedTurns} ` +
      `failedAssertions=${report.summary.failedAssertions}`,
    )
    console.log(`runRoot=${report.artifacts.runRoot}`)
  } else if (report.source === 'session-audit') {
    console.log(
      `sessions=${report.summary.sessions} roots=${report.summary.graphRoots} ` +
      `subagents=${report.summary.subagents} sideEffects=${report.summary.sideEffectExecutions} ` +
      `duplicateAttempts=${report.summary.duplicateSideEffectAttempts} ` +
      `failedAssertions=${report.summary.failedAssertions}`,
    )
    console.log(`sessionRoot=${report.artifacts.sessionRoot}`)
  } else {
    console.log(
      `calls=${report.summary.calls} faults=${report.summary.injectedFaults} ` +
      `errors=${report.summary.errorResults} failedAssertions=${report.summary.failedAssertions}`,
    )
  }
  if (output) console.log(`report=${output}`)
  if (junit) console.log(`junit=${junit}`)
  if (html) console.log(`html=${html}`)
  return report.status === 'passed' ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => {
      process.exitCode = code
    },
    (error) => {
      const contractError = error instanceof ContractValidationError
      const scenarioError = error instanceof ScenarioValidationError
      const prefix = contractError ? 'contract error' : scenarioError ? 'scenario error' : 'error'
      console.error(`${prefix}: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = contractError || scenarioError ? 2 : 3
    },
  )
}

export const cliVersion = VERSION
export const cliName = basename(process.argv[1] ?? 'dsh-rel')
