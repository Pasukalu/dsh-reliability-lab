#!/usr/bin/env node

import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadScenario } from './scenario.js'
import { runScenario } from './runner.js'
import { writeJsonReport, writeJUnitReport } from './report.js'
import { ScenarioValidationError } from './contracts.js'
import { materializeReplayOverride, replayFaultCount } from './replay.js'
import { inspectSessionFile } from './session-log.js'

const VERSION = '0.4.0-alpha.0'

function help() {
  return `dsh-rel ${VERSION}

Usage:
  dsh-rel validate <scenario.yaml>
  dsh-rel run <scenario.yaml> [--output <report.json>] [--junit <report.xml>]
              [--run-root <empty-directory>] [--no-write]
  dsh-rel replay-override <scenario.yaml> [--output <replay.override.json>]
  dsh-rel inspect-session <session.jsonl> [--output <inspection.json>]
  dsh-rel --version

Commands:
  validate   Parse and validate a Scenario v1 document.
  run        Execute a fixture, session audit, or isolated DSH Headless/recovery scenario.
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
  if (!['validate', 'run', 'replay-override', 'inspect-session'].includes(command)) {
    throw new Error(`unknown command ${JSON.stringify(command)}`)
  }
  if (!file || file.startsWith('--')) throw new Error(`${command} requires a scenario file`)

  if (command === 'inspect-session') {
    const inspection = await inspectSessionFile(resolve(file))
    const outputFile = option(argv, '--output')
    if (outputFile) {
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
    const replay = await materializeReplayOverride(scenario, { source: scenarioFile })
    const outputFile = option(argv, '--output') ?? join(
      process.cwd(),
      '.dsh-rel',
      'replay',
      `${slug(scenario.name)}.override.json`,
    )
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
  const report = await runScenario(scenario, { source: scenarioFile, runRoot })
  let output
  if (!argv.includes('--no-write')) {
    output = option(argv, '--output') ?? join(
      process.cwd(),
      '.dsh-rel',
      'results',
      `${slug(scenario.name)}-${Date.now()}.json`,
    )
    output = await writeJsonReport(output, report)
  }
  const junitFile = option(argv, '--junit')
  const junit = junitFile ? await writeJUnitReport(junitFile, report) : undefined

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
  return report.status === 'passed' ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => {
      process.exitCode = code
    },
    (error) => {
      const prefix = error instanceof ScenarioValidationError ? 'scenario error' : 'error'
      console.error(`${prefix}: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = error instanceof ScenarioValidationError ? 2 : 3
    },
  )
}

export const cliVersion = VERSION
export const cliName = basename(process.argv[1] ?? 'dsh-rel')
