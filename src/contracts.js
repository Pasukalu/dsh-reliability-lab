export const SCENARIO_VERSION = 1
export const REPORT_VERSION = 1

const assertionTypes = new Set([
  'fault.injected',
  'tool.callCount',
  'result.errorCount',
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
  if (scenario.seed === undefined) scenario.seed = 1
  if (!Number.isInteger(scenario.seed) || scenario.seed < 0) {
    issues.push('seed must be a non-negative integer')
  }

  if (!Array.isArray(scenario.faults) || scenario.faults.length === 0) {
    issues.push('faults must contain at least one fault rule')
  } else {
    scenario.faults.forEach((fault, index) => {
      const path = `faults[${index}]`
      if (!isObject(fault)) {
        issues.push(`${path} must be an object`)
        return
      }
      if (fault.id === undefined) fault.id = `fault-${index + 1}`
      if (typeof fault.id !== 'string' || fault.id.trim() === '') {
        issues.push(`${path}.id must be a non-empty string`)
      }
      if (fault.target !== 'tool') {
        issues.push(`${path}.target must equal "tool" in Scenario v1`)
      }
      if (typeof fault.tool !== 'string' || fault.tool.trim() === '') {
        issues.push(`${path}.tool must be a non-empty string`)
      }
      if (fault.occurrence === undefined) fault.occurrence = 1
      if (!positiveInteger(fault.occurrence)) {
        issues.push(`${path}.occurrence must be a positive integer`)
      }
      if (!isObject(fault.effect)) {
        issues.push(`${path}.effect must be an object`)
        return
      }
      if (!['timeout', 'throw'].includes(fault.effect.type)) {
        issues.push(`${path}.effect.type must be "timeout" or "throw"`)
      }
      if (fault.effect.type === 'timeout') {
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
    })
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
      if (assertion.type === 'tool.callCount') {
        if (typeof assertion.tool !== 'string' || assertion.tool.trim() === '') {
          issues.push(`${path}.tool must be a non-empty string`)
        }
        const limits = ['equals', 'min', 'max'].filter((key) => assertion[key] !== undefined)
        if (limits.length !== 1) {
          issues.push(`${path} must define exactly one of equals, min, or max`)
        }
        for (const key of limits) {
          if (!Number.isInteger(assertion[key]) || assertion[key] < 0) {
            issues.push(`${path}.${key} must be a non-negative integer`)
          }
        }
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
