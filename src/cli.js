#!/usr/bin/env node

import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadScenario } from './scenario.js'
import { runScenario } from './runner.js'
import { writeJsonReport } from './report.js'
import { ScenarioValidationError } from './contracts.js'

const VERSION = '0.1.0-alpha.0'

function help() {
  return `dsh-rel ${VERSION}

Usage:
  dsh-rel validate <scenario.yaml>
  dsh-rel run <scenario.yaml> [--output <report.json>] [--no-write]
  dsh-rel --version

Commands:
  validate   Parse and validate a Scenario v1 document.
  run        Execute the scenario's keyless offline fixture.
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
  if (!['validate', 'run'].includes(command)) throw new Error(`unknown command ${JSON.stringify(command)}`)
  if (!file || file.startsWith('--')) throw new Error(`${command} requires a scenario file`)

  const scenarioFile = resolve(file)
  const scenario = await loadScenario(scenarioFile)
  if (command === 'validate') {
    console.log(`valid Scenario v${scenario.version}: ${scenario.name}`)
    return 0
  }

  const report = await runScenario(scenario, { source: scenarioFile })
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

  const result = report.status === 'passed' ? 'PASS' : 'FAIL'
  console.log(`${result} ${scenario.name}`)
  console.log(
    `calls=${report.summary.calls} faults=${report.summary.injectedFaults} ` +
    `errors=${report.summary.errorResults} failedAssertions=${report.summary.failedAssertions}`,
  )
  if (output) console.log(`report=${output}`)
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
