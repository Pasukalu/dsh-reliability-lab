export const SCENARIO_VERSION = 1
export const REPORT_VERSION = 5

const assertionTypes = new Set([
  'fault.injected',
  'replay.patchCount',
  'tool.callCount',
  'result.errorCount',
  'process.exitCode',
  'process.timedOut',
  'crash.readyObserved',
  'crash.exitCode',
  'crash.openTurnCount',
  'recovery.exitCode',
  'recovery.timedOut',
  'recovery.loadedSessionCount',
  'session.count',
  'session.sequenceContiguous',
  'session.openTurnCount',
  'session.interruptedTurnCount',
  'session.turnReasonCount',
  'session.eventCount',
  'session.graph.rootCount',
  'session.graph.edgeCount',
  'session.graph.subagentCount',
  'session.graph.orphanCount',
  'session.graph.cycleCount',
  'session.graph.maxDepth',
  'session.graph.depthMismatchCount',
  'session.graph.duplicateIdCount',
  'session.graph.valid',
  'session.graph.depthConsistent',
  'sideEffect.executionCount',
  'sideEffect.succeededCount',
  'sideEffect.failedCount',
  'sideEffect.unsettledCount',
  'sideEffect.uniqueKeyCount',
  'sideEffect.missingKeyCount',
  'sideEffect.invalidArgumentCount',
  'sideEffect.duplicateAttemptCount',
  'sideEffect.duplicateSuccessCount',
  'sideEffect.atMostOnce',
  'sideEffect.successfulAtMostOnce',
])

const replayChunkTypes = new Set([
  'block-start',
  'text-delta',
  'reasoning-delta',
  'tool-call-delta',
  'block-end',
  'usage',
  'finish',
])

export class ScenarioValidationError extends Error {
  constructor(issues, source = 'scenario') {
    super(`Invalid ${source}:\n${issues.map((issue) => `- ${issue}`).join('\n')}`)
    this.name = 'ScenarioValidationError'
    this.issues = issues
  }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function positiveInteger(value) {
  return Number.isInteger(value) && value > 0
}

function validateComparison(assertion, path, issues) {
  const limits = ['equals', 'min', 'max'].filter((key) => assertion[key] !== undefined)
  if (limits.length !== 1) {
    issues.push(`${path} must define exactly one of equals, min, or max`)
  }
  for (const key of limits) {
    if (!Number.isInteger(assertion[key]) || assertion[key] < 0) {
      issues.push(`${path}.${key} must be a non-negative integer`)
    }
  }
}

function validateStringArray(value, path, issues) {
  if (!Array.isArray(value)) {
    issues.push(`${path} must be an array`)
    return
  }
  value.forEach((item, index) => {
    if (typeof item !== 'string' || item.trim() === '') {
      issues.push(`${path}[${index}] must be a non-empty string`)
    }
  })
}

function validateRuntime(runtime, issues) {
  if (!isObject(runtime)) {
    issues.push('runtime must be an object')
    return
  }
  if (!['headless', 'crash-recovery'].includes(runtime.mode)) {
    issues.push('runtime.mode must be "headless" or "crash-recovery"')
  }
  if (typeof runtime.task !== 'string' || runtime.task.trim() === '') {
    issues.push('runtime.task must be a non-empty string')
  }
  if (runtime.command === undefined) runtime.command = 'dsh'
  if (typeof runtime.command !== 'string' || runtime.command.trim() === '') {
    issues.push('runtime.command must be a non-empty string')
  }
  if (runtime.profile === undefined) runtime.profile = 'headless'
  if (typeof runtime.profile !== 'string' || runtime.profile.trim() === '') {
    issues.push('runtime.profile must be a non-empty string')
  }
  for (const key of ['commandArgs', 'launcherArgs']) {
    if (runtime[key] === undefined) runtime[key] = []
    validateStringArray(runtime[key], `runtime.${key}`, issues)
  }
  if (runtime.timeoutMs === undefined) runtime.timeoutMs = 120_000
  if (!Number.isInteger(runtime.timeoutMs) || runtime.timeoutMs < 10 || runtime.timeoutMs > 600_000) {
    issues.push('runtime.timeoutMs must be an integer from 10 to 600000')
  }
  if (runtime.mode === 'crash-recovery') {
    if (runtime.crashDelayMs === undefined) runtime.crashDelayMs = 250
    if (
      !Number.isInteger(runtime.crashDelayMs) ||
      runtime.crashDelayMs < 0 ||
      runtime.crashDelayMs > 10_000
    ) {
      issues.push('runtime.crashDelayMs must be an integer from 0 to 10000')
    }
    if (runtime.recoveryTimeoutMs === undefined) runtime.recoveryTimeoutMs = 30_000
    if (
      !Number.isInteger(runtime.recoveryTimeoutMs) ||
      runtime.recoveryTimeoutMs < 10 ||
      runtime.recoveryTimeoutMs > 600_000
    ) {
      issues.push('runtime.recoveryTimeoutMs must be an integer from 10 to 600000')
    }
    if (
      runtime.crashFaultId !== undefined &&
      (typeof runtime.crashFaultId !== 'string' || runtime.crashFaultId.trim() === '')
    ) {
      issues.push('runtime.crashFaultId must be a non-empty string when provided')
    }
  }
  if (runtime.killGraceMs === undefined) runtime.killGraceMs = 1_000
  if (!Number.isInteger(runtime.killGraceMs) || runtime.killGraceMs < 0 || runtime.killGraceMs > 10_000) {
    issues.push('runtime.killGraceMs must be an integer from 0 to 10000')
  }
  if (runtime.maxOutputBytes === undefined) runtime.maxOutputBytes = 1_048_576
  if (
    !Number.isInteger(runtime.maxOutputBytes) ||
    runtime.maxOutputBytes < 1_024 ||
    runtime.maxOutputBytes > 10_485_760
  ) {
    issues.push('runtime.maxOutputBytes must be an integer from 1024 to 10485760')
  }
  if (runtime.permissionMode === undefined) runtime.permissionMode = 'workspace-write'
  if (!['read-only', 'workspace-write'].includes(runtime.permissionMode)) {
    issues.push('runtime.permissionMode must be "read-only" or "workspace-write"')
  }
  for (const key of ['homeTemplate', 'workspaceTemplate']) {
    if (
      runtime[key] !== undefined &&
      (typeof runtime[key] !== 'string' || runtime[key].trim() === '')
    ) {
      issues.push(`runtime.${key} must be a non-empty string when provided`)
    }
  }
  if (runtime.env === undefined) runtime.env = {}
  if (!isObject(runtime.env)) {
    issues.push('runtime.env must be an object')
  } else {
    for (const [key, value] of Object.entries(runtime.env)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
        issues.push(`runtime.env contains invalid environment key ${JSON.stringify(key)}`)
      }
      if (typeof value !== 'string') {
        issues.push(`runtime.env.${key} must be a string`)
      }
    }
  }
}

function validateReplay(replay, issues) {
  if (!isObject(replay)) {
    issues.push('replay must be an object')
    return
  }
  if (typeof replay.fixture !== 'string' || replay.fixture.trim() === '') {
    issues.push('replay.fixture must be a non-empty string')
  }
  if (replay.mode === undefined) replay.mode = 'insert'
  if (!['insert', 'patch'].includes(replay.mode)) {
    issues.push('replay.mode must be "insert" or "patch"')
  }
  if (replay.provider === undefined) replay.provider = 'deepseek-official'
  if (typeof replay.provider !== 'string' || replay.provider.trim() === '') {
    issues.push('replay.provider must be a non-empty string')
  }
  if (replay.model === undefined) replay.model = 'deepseek-v4-flash'
  if (typeof replay.model !== 'string' || replay.model.trim() === '') {
    issues.push('replay.model must be a non-empty string')
  }
  if (replay.paceMs === undefined) replay.paceMs = 0
  if (!Number.isInteger(replay.paceMs) || replay.paceMs < 0 || replay.paceMs > 30_000) {
    issues.push('replay.paceMs must be an integer from 0 to 30000')
  }
}

function validateAudit(audit, issues) {
  if (!isObject(audit)) {
    issues.push('audit must be an object')
    return
  }
  if (typeof audit.sessionRoot !== 'string' || audit.sessionRoot.trim() === '') {
    issues.push('audit.sessionRoot must be a non-empty string')
  }
}

function validateSideEffects(sideEffects, issues) {
  if (!Array.isArray(sideEffects) || sideEffects.length === 0) {
    issues.push('sideEffects must be a non-empty array when provided')
    return
  }
  const ids = new Set()
  sideEffects.forEach((rule, index) => {
    const path = `sideEffects[${index}]`
    if (!isObject(rule)) {
      issues.push(`${path} must be an object`)
      return
    }
    if (typeof rule.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(rule.id)) {
      issues.push(`${path}.id must use letters, digits, dot, underscore, or hyphen`)
    } else if (ids.has(rule.id)) {
      issues.push(`${path}.id duplicates ${JSON.stringify(rule.id)}`)
    } else {
      ids.add(rule.id)
    }
    if (typeof rule.tool !== 'string' || rule.tool.trim() === '') {
      issues.push(`${path}.tool must be a non-empty string`)
    }
    if (rule.source === undefined) rule.source = 'all'
    if (!['native', 'code', 'all'].includes(rule.source)) {
      issues.push(`${path}.source must be "native", "code", or "all"`)
    }
    if (rule.keyPaths === undefined) rule.keyPaths = []
    if (!Array.isArray(rule.keyPaths)) {
      issues.push(`${path}.keyPaths must be an array`)
    } else {
      const pointers = new Set()
      rule.keyPaths.forEach((pointer, pointerIndex) => {
        if (typeof pointer !== 'string' || !pointer.startsWith('/')) {
          issues.push(`${path}.keyPaths[${pointerIndex}] must be a JSON Pointer beginning with "/"`)
        } else if (pointers.has(pointer)) {
          issues.push(`${path}.keyPaths[${pointerIndex}] duplicates ${JSON.stringify(pointer)}`)
        } else {
          pointers.add(pointer)
        }
      })
    }
  })
}

/**
 * Validate and normalize a Scenario v1 document.
 * The returned object is a detached clone and can be safely enriched with runtime state.
 */
export function validateScenario(input, source = 'scenario') {
  const issues = []
  if (!isObject(input)) {
    throw new ScenarioValidationError(['root must be an object'], source)
  }

  const scenario = structuredClone(input)

  if (scenario.version !== SCENARIO_VERSION) {
    issues.push(`version must equal ${SCENARIO_VERSION}`)
  }
  if (typeof scenario.name !== 'string' || scenario.name.trim() === '') {
    issues.push('name must be a non-empty string')
  }
  if (
    scenario.harnessVersion !== undefined &&
    (typeof scenario.harnessVersion !== 'string' || scenario.harnessVersion.trim() === '')
  ) {
    issues.push('harnessVersion must be a non-empty string when provided')
  } else if (scenario.harnessVersion !== undefined) {
    scenario.harnessVersion = scenario.harnessVersion.trim()
  }
  if (scenario.seed === undefined) scenario.seed = 1
  if (!Number.isInteger(scenario.seed) || scenario.seed < 0) {
    issues.push('seed must be a non-negative integer')
  }

  if (scenario.audit !== undefined) validateAudit(scenario.audit, issues)
  if (scenario.sideEffects !== undefined) validateSideEffects(scenario.sideEffects, issues)
  if (
    scenario.faults === undefined &&
    (scenario.audit !== undefined || scenario.sideEffects !== undefined)
  ) {
    scenario.faults = []
  }

  if (!Array.isArray(scenario.faults)) {
    issues.push('faults must contain at least one fault rule')
  } else if (
    scenario.faults.length === 0 &&
    scenario.audit === undefined &&
    scenario.sideEffects === undefined
  ) {
    issues.push('faults must contain at least one fault rule')
  } else {
    const faultIds = new Set()
    const faultSlots = new Set()
    scenario.faults.forEach((fault, index) => {
      const path = `faults[${index}]`
      if (!isObject(fault)) {
        issues.push(`${path} must be an object`)
        return
      }
      if (fault.id === undefined) fault.id = `fault-${index + 1}`
      if (typeof fault.id !== 'string' || fault.id.trim() === '') {
        issues.push(`${path}.id must be a non-empty string`)
      } else if (faultIds.has(fault.id)) {
        issues.push(`${path}.id duplicates ${JSON.stringify(fault.id)}`)
      } else {
        faultIds.add(fault.id)
      }
      if (!['tool', 'llm'].includes(fault.target)) {
        issues.push(`${path}.target must be "tool" or "llm"`)
      }
      if (fault.occurrence === undefined) fault.occurrence = 1
      if (!positiveInteger(fault.occurrence)) {
        issues.push(`${path}.occurrence must be a positive integer`)
      }
      if (fault.target === 'tool') {
        if (typeof fault.tool !== 'string' || fault.tool.trim() === '') {
          issues.push(`${path}.tool must be a non-empty string`)
        } else if (positiveInteger(fault.occurrence)) {
          const slot = `tool:${fault.tool}:${fault.occurrence}`
          if (faultSlots.has(slot)) issues.push(`${path} duplicates tool/occurrence slot ${slot}`)
          faultSlots.add(slot)
        }
      }
      if (fault.target === 'llm' && positiveInteger(fault.occurrence)) {
        const slot = `llm:${fault.occurrence}`
        if (faultSlots.has(slot)) issues.push(`${path} duplicates LLM occurrence ${fault.occurrence}`)
        faultSlots.add(slot)
      }
      if (!isObject(fault.effect)) {
        issues.push(`${path}.effect must be an object`)
        return
      }
      const allowedEffects = fault.target === 'llm' ? ['throw', 'hang'] : ['timeout', 'throw']
      if (!allowedEffects.includes(fault.effect.type)) {
        issues.push(`${path}.effect.type must be ${allowedEffects.map((value) => JSON.stringify(value)).join(' or ')}`)
      }
      if (fault.target === 'tool' && fault.effect.type === 'timeout') {
        if (fault.effect.durationMs === undefined) fault.effect.durationMs = 0
        if (
          !Number.isInteger(fault.effect.durationMs) ||
          fault.effect.durationMs < 0 ||
          fault.effect.durationMs > 30_000
        ) {
          issues.push(`${path}.effect.durationMs must be an integer from 0 to 30000`)
        }
      }
      if (
        fault.effect.message !== undefined &&
        (typeof fault.effect.message !== 'string' || fault.effect.message.trim() === '')
      ) {
        issues.push(`${path}.effect.message must be a non-empty string when provided`)
      }
      if (fault.target === 'llm' && fault.effect.type === 'throw') {
        if (fault.effect.code === undefined) fault.effect.code = 'RELIABILITY_INJECTED_LLM_THROW'
        if (typeof fault.effect.code !== 'string' || fault.effect.code.trim() === '') {
          issues.push(`${path}.effect.code must be a non-empty string`)
        }
        if (fault.effect.chunks === undefined) fault.effect.chunks = []
        if (!Array.isArray(fault.effect.chunks)) {
          issues.push(`${path}.effect.chunks must be an array`)
        } else {
          fault.effect.chunks.forEach((chunk, chunkIndex) => {
            if (!isObject(chunk) || !replayChunkTypes.has(chunk.type)) {
              issues.push(`${path}.effect.chunks[${chunkIndex}] must have a known StreamChunk type`)
            }
          })
        }
      }
      if (fault.target === 'llm' && fault.effect.type === 'hang' && fault.effect.readyFile !== undefined) {
        const readyFile = fault.effect.readyFile
        const segments = typeof readyFile === 'string' ? readyFile.split(/[\\/]/) : []
        if (
          typeof readyFile !== 'string' ||
          readyFile.trim() === '' ||
          readyFile.startsWith('/') ||
          /^[A-Za-z]:/.test(readyFile) ||
          segments.includes('..')
        ) {
          issues.push(`${path}.effect.readyFile must be a safe relative path when provided`)
        }
      }
    })
  }

  if (scenario.runtime !== undefined) validateRuntime(scenario.runtime, issues)
  if (scenario.replay !== undefined) validateReplay(scenario.replay, issues)
  const executionModes = ['runtime', 'fixture', 'audit'].filter((key) => scenario[key] !== undefined)
  if (executionModes.length > 1) {
    issues.push(`${executionModes.join(', ')} are mutually exclusive execution modes`)
  }
  if (scenario.audit !== undefined && scenario.replay !== undefined) {
    issues.push('audit and replay are mutually exclusive')
  }
  if (scenario.fixture !== undefined && scenario.sideEffects !== undefined) {
    issues.push('sideEffects require hosted session logs or audit.sessionRoot')
  }
  if (
    scenario.sideEffects !== undefined &&
    scenario.runtime === undefined &&
    scenario.audit === undefined
  ) {
    issues.push('sideEffects require runtime or audit.sessionRoot')
  }
  if (
    scenario.runtime !== undefined &&
    scenario.faults?.some((fault) => fault?.target === 'llm') &&
    scenario.replay === undefined
  ) {
    issues.push('replay is required for headless scenarios with LLM faults')
  }
  if (scenario.runtime?.mode === 'crash-recovery') {
    const hangFaults = scenario.faults?.filter(
      (fault) => fault?.target === 'llm' && fault.effect?.type === 'hang',
    ) ?? []
    if (hangFaults.length === 0) {
      issues.push('crash-recovery requires at least one LLM hang fault')
    } else if (scenario.runtime.crashFaultId === undefined) {
      scenario.runtime.crashFaultId = hangFaults[0].id
    } else if (!hangFaults.some((fault) => fault.id === scenario.runtime.crashFaultId)) {
      issues.push('runtime.crashFaultId must identify an LLM hang fault')
    }
    if (scenario.replay === undefined) issues.push('crash-recovery requires replay')
  }

  if (scenario.fixture !== undefined) {
    if (!isObject(scenario.fixture)) {
      issues.push('fixture must be an object')
    } else if (!Array.isArray(scenario.fixture.calls)) {
      issues.push('fixture.calls must be an array')
    } else {
      scenario.fixture.calls.forEach((call, index) => {
        if (!isObject(call)) {
          issues.push(`fixture.calls[${index}] must be an object`)
        } else if (typeof call.tool !== 'string' || call.tool.trim() === '') {
          issues.push(`fixture.calls[${index}].tool must be a non-empty string`)
        }
      })
    }
  }

  if (scenario.assertions === undefined) scenario.assertions = []
  if (!Array.isArray(scenario.assertions)) {
    issues.push('assertions must be an array')
  } else {
    const sideEffectIds = new Set(
      (Array.isArray(scenario.sideEffects) ? scenario.sideEffects : [])
        .filter((rule) => isObject(rule) && typeof rule.id === 'string')
        .map((rule) => rule.id),
    )
    scenario.assertions.forEach((assertion, index) => {
      const path = `assertions[${index}]`
      if (!isObject(assertion)) {
        issues.push(`${path} must be an object`)
        return
      }
      if (!assertionTypes.has(assertion.type)) {
        issues.push(`${path}.type is not supported in Scenario v1`)
        return
      }
      if (assertion.type.startsWith('sideEffect.')) {
        if (typeof assertion.effect !== 'string' || assertion.effect.trim() === '') {
          issues.push(`${path}.effect must be a non-empty side-effect rule id`)
        } else if (!sideEffectIds.has(assertion.effect)) {
          issues.push(`${path}.effect references unknown side-effect rule ${JSON.stringify(assertion.effect)}`)
        }
      }
      if (assertion.type === 'tool.callCount') {
        if (typeof assertion.tool !== 'string' || assertion.tool.trim() === '') {
          issues.push(`${path}.tool must be a non-empty string`)
        }
        validateComparison(assertion, path, issues)
      } else if ([
        'crash.openTurnCount',
        'recovery.loadedSessionCount',
        'session.count',
        'session.openTurnCount',
        'session.interruptedTurnCount',
        'session.graph.rootCount',
        'session.graph.edgeCount',
        'session.graph.subagentCount',
        'session.graph.orphanCount',
        'session.graph.cycleCount',
        'session.graph.maxDepth',
        'session.graph.depthMismatchCount',
        'session.graph.duplicateIdCount',
        'sideEffect.executionCount',
        'sideEffect.succeededCount',
        'sideEffect.failedCount',
        'sideEffect.unsettledCount',
        'sideEffect.uniqueKeyCount',
        'sideEffect.missingKeyCount',
        'sideEffect.invalidArgumentCount',
        'sideEffect.duplicateAttemptCount',
        'sideEffect.duplicateSuccessCount',
      ].includes(assertion.type)) {
        validateComparison(assertion, path, issues)
      } else if (['process.exitCode', 'crash.exitCode', 'recovery.exitCode'].includes(assertion.type)) {
        if (
          !Object.hasOwn(assertion, 'equals') ||
          !(assertion.equals === null || (Number.isInteger(assertion.equals) && assertion.equals >= 0))
        ) {
          issues.push(`${path}.equals must be null or a non-negative integer`)
        }
      } else if ([
        'process.timedOut',
        'crash.readyObserved',
        'recovery.timedOut',
        'session.sequenceContiguous',
        'session.graph.valid',
        'session.graph.depthConsistent',
        'sideEffect.atMostOnce',
        'sideEffect.successfulAtMostOnce',
      ].includes(assertion.type)) {
        if (typeof assertion.equals !== 'boolean') issues.push(`${path}.equals must be a boolean`)
      } else if (assertion.type === 'session.turnReasonCount') {
        if (typeof assertion.reason !== 'string' || assertion.reason.trim() === '') {
          issues.push(`${path}.reason must be a non-empty string`)
        }
        if (!Number.isInteger(assertion.count) || assertion.count < 0) {
          issues.push(`${path}.count must be a non-negative integer`)
        }
      } else if (assertion.type === 'session.eventCount') {
        if (typeof assertion.eventType !== 'string' || assertion.eventType.trim() === '') {
          issues.push(`${path}.eventType must be a non-empty string`)
        }
        validateComparison(assertion, path, issues)
      } else {
        if (!Number.isInteger(assertion.count) || assertion.count < 0) {
          issues.push(`${path}.count must be a non-negative integer`)
        }
      }
    })
  }

  if (issues.length > 0) throw new ScenarioValidationError(issues, source)
  return scenario
}

export function isPlainObject(value) {
  return isObject(value)
}
