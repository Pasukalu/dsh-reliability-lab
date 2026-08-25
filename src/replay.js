import { readFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { validateScenario } from './contracts.js'
import { deriveReplayEntries } from './session-log.js'

export const LLM_THROW_CODE = 'RELIABILITY_INJECTED_LLM_THROW'

function scenarioDirectory(source) {
  if (typeof source !== 'string' || source === '' || source === 'scenario') return process.cwd()
  return dirname(resolve(source))
}

export function resolveScenarioFile(source, file) {
  return isAbsolute(file) ? resolve(file) : resolve(scenarioDirectory(source), file)
}

function safeReadyFile(root, relativeFile) {
  const target = resolve(root, relativeFile)
  const rel = relative(resolve(root), target)
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('replay readyFile escapes its run root')
  return target
}

function replayEntry(fault, options) {
  if (fault.effect.type === 'hang') {
    const configured = fault.effect.readyFile ?? `markers/${fault.id}.ready`
    return options.readyRoot === undefined
      ? { kind: 'hang', ...(fault.effect.readyFile === undefined ? {} : { readyFile: configured }) }
      : { kind: 'hang', readyFile: safeReadyFile(options.readyRoot, configured) }
  }
  return {
    kind: 'throw',
    chunks: structuredClone(fault.effect.chunks ?? []),
    message: fault.effect.message ?? `injected LLM failure at call ${fault.occurrence}`,
    code: fault.effect.code ?? LLM_THROW_CODE,
  }
}

/** Build an official @deepseek-ai/dsh-llm-replay override document. */
export function buildReplayOverride(input, options = {}) {
  const scenario = validateScenario(input, options.source ?? 'scenario')
  const faults = scenario.faults
    .filter((fault) => fault.target === 'llm')
    .sort((a, b) => a.occurrence - b.occurrence)
  if (faults.length === 0) throw new Error('replay override requires at least one LLM fault')

  const mode = options.mode ?? scenario.replay?.mode ?? 'patch'
  if (mode === 'patch') {
    return {
      patches: faults.map((fault) => ({
        at: fault.occurrence - 1,
        entry: replayEntry(fault, options),
      })),
    }
  }
  if (mode !== 'insert') throw new Error(`unsupported replay override mode ${JSON.stringify(mode)}`)

  const derived = structuredClone(options.derivedEntries ?? [])
  const total = derived.length + faults.length
  const byOccurrence = new Map(faults.map((fault) => [fault.occurrence, fault]))
  for (const fault of faults) {
    if (fault.occurrence > total) {
      throw new Error(
        `LLM fault ${fault.id} occurrence ${fault.occurrence} exceeds the materialized script length ${total}`,
      )
    }
  }

  const output = []
  let derivedIndex = 0
  for (let occurrence = 1; occurrence <= total; occurrence += 1) {
    const fault = byOccurrence.get(occurrence)
    if (fault) output.push(replayEntry(fault, options))
    else output.push(derived[derivedIndex++])
  }
  return output
}

/** Load the configured fixture when insertion mode needs to preserve recorded calls. */
export async function materializeReplayOverride(input, options = {}) {
  const source = options.source ?? 'scenario'
  const scenario = validateScenario(input, source)
  const mode = options.mode ?? scenario.replay?.mode ?? 'patch'
  if (mode === 'patch') return buildReplayOverride(scenario, { ...options, mode, source })
  if (!scenario.replay) throw new Error('insert replay mode requires replay.fixture')
  const fixture = resolveScenarioFile(source, scenario.replay.fixture)
  const text = await readFile(fixture, 'utf8')
  const derivedEntries = deriveReplayEntries(text, fixture)
  return buildReplayOverride(scenario, { ...options, mode, source, derivedEntries })
}

export function replayFaultCount(override) {
  if (Array.isArray(override)) return override.filter((entry) => entry.kind !== 'chunks').length
  return override.patches.length
}

export function replayRetryableCodes(input) {
  const scenario = validateScenario(input)
  return [...new Set(scenario.faults
    .filter((fault) => fault.target === 'llm' && fault.effect.type === 'throw')
    .map((fault) => fault.effect.code ?? LLM_THROW_CODE))]
}
