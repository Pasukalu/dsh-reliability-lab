import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path'
import { createFaultController } from './fault-controller.js'
import { parseScenario } from './scenario.js'
import { REPORT_VERSION, validateScenario } from './contracts.js'
import { reportEnvironment } from './version.js'

export const name = 'dsh-reliability-lab'
export const inject = ['tools']

function resolveScenario(config) {
  if (config.scenario !== undefined) return validateScenario(config.scenario, 'plugin config scenario')
  if (typeof config.scenarioPath === 'string' && config.scenarioPath.trim() !== '') {
    const file = resolve(config.scenarioPath)
    return parseScenario(readFileSync(file, 'utf8'), file)
  }
  throw new Error('dsh-reliability-lab requires scenario or scenarioPath when enabled')
}

function safeReportPath(config) {
  if (config.reportPath === undefined) return undefined
  if (typeof config.reportPath !== 'string' || config.reportPath.trim() === '') {
    throw new Error('reportPath must be a non-empty string')
  }
  const root = resolve(config.reportRoot ?? process.cwd())
  const target = isAbsolute(config.reportPath)
    ? resolve(config.reportPath)
    : resolve(root, config.reportPath)
  const rel = relative(root, target)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`reportPath must stay inside reportRoot: ${root}`)
  }
  mkdirSync(root, { recursive: true })
  mkdirSync(dirname(target), { recursive: true })
  const realRoot = realpathSync(root)
  const realParent = realpathSync(dirname(target))
  const realRelative = relative(realRoot, realParent)
  if (realRelative.startsWith('..') || isAbsolute(realRelative)) {
    throw new Error(`reportPath resolves outside reportRoot: ${root}`)
  }
  return resolve(realParent, basename(target))
}

function writeSnapshot(target, scenario, snapshot) {
  if (!target) return
  mkdirSync(dirname(target), { recursive: true })
  const temporary = `${target}.${randomUUID()}.tmp`
  const report = {
    schemaVersion: REPORT_VERSION,
    source: 'dsh-plugin',
    generatedAt: new Date().toISOString(),
    scenario: { name: scenario.name, version: scenario.version, seed: scenario.seed },
    status: 'running',
    environment: process.env.DSH_REL_HARNESS_VERSION === undefined
      ? reportEnvironment(scenario.harnessVersion)
      : reportEnvironment(),
    summary: {
      calls: Object.values(snapshot.callsByTool).reduce((sum, count) => sum + count, 0),
      injectedFaults: snapshot.injectedFaults.length,
      errorResults: snapshot.errorResults,
    },
    faults: snapshot.injectedFaults,
    timeline: snapshot.events,
  }
  writeFileSync(temporary, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  renameSync(temporary, target)
}

/**
 * DSH Cordis plugin entry point. Fault injection is opt-in and inert by default.
 * Configuration is manually validated to keep the plugin runtime dependency-free.
 */
export function apply(ctx, config = {}) {
  if (config.enabled !== true) return
  const scenario = resolveScenario(config)
  const reportPath = safeReportPath(config)
  const maxDelayMs = config.maxDelayMs ?? 5_000
  if (!Number.isInteger(maxDelayMs) || maxDelayMs < 0 || maxDelayMs > 30_000) {
    throw new Error('maxDelayMs must be an integer from 0 to 30000')
  }

  for (const fault of scenario.faults.filter((candidate) => candidate.target === 'tool')) {
    if (fault.tool === '*' && config.allowWildcard !== true) {
      throw new Error('wildcard tool faults require allowWildcard: true')
    }
    if (Array.isArray(config.allowTools) && fault.tool !== '*' && !config.allowTools.includes(fault.tool)) {
      throw new Error(`fault tool ${JSON.stringify(fault.tool)} is not present in allowTools`)
    }
    if (fault.effect.type === 'timeout' && fault.effect.durationMs > maxDelayMs) {
      throw new Error(`fault ${fault.id} duration exceeds maxDelayMs`)
    }
  }

  const controller = createFaultController(scenario)
  ctx.on('tools/execute', async (exec, next) => {
    try {
      return await controller.intercept(exec, next)
    } finally {
      writeSnapshot(reportPath, scenario, controller.snapshot())
    }
  })
}
