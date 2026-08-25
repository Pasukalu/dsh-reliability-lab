const TIMEOUT_CODE = 'RELIABILITY_INJECTED_TIMEOUT'
const THROW_CODE = 'RELIABILITY_INJECTED_THROW'

export class InjectedFaultError extends Error {
  constructor(message, faultId) {
    super(message)
    this.name = 'InjectedFaultError'
    this.code = THROW_CODE
    this.faultId = faultId
  }
}

function textResult(message, code) {
  return {
    content: [{ type: 'text', text: `Error: ${message}` }],
    isError: true,
    error: {
      message,
      info: { name: 'InjectedReliabilityFault', code },
    },
  }
}

function wait(durationMs, signal) {
  if (durationMs === 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const cleanup = () => signal?.removeEventListener('abort', onAbort)
    const timer = setTimeout(() => {
      cleanup()
      resolve()
    }, durationMs)
    const onAbort = () => {
      clearTimeout(timer)
      cleanup()
      reject(signal.reason ?? new Error('tool execution aborted'))
    }
    if (signal?.aborted) return onAbort()
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export class FaultController {
  constructor(scenario) {
    this.scenario = scenario
    this.sequence = 0
    this.callsByTool = new Map()
    this.errorResults = 0
    this.events = []
    this.rules = scenario.faults
      .filter((fault) => fault.target === 'tool')
      .map((fault) => ({ fault, seen: 0, injected: false }))
  }

  #event(kind, data) {
    const event = { sequence: ++this.sequence, kind, ...data }
    this.events.push(event)
    return event
  }

  #matchingRule(tool) {
    let selected
    for (const state of this.rules) {
      if (state.fault.tool !== '*' && state.fault.tool !== tool) continue
      state.seen += 1
      if (!selected && !state.injected && state.seen === state.fault.occurrence) {
        selected = state
      }
    }
    return selected
  }

  async intercept(exec, next) {
    const tool = exec.name
    const callNumber = (this.callsByTool.get(tool) ?? 0) + 1
    this.callsByTool.set(tool, callNumber)
    this.#event('tool.call', { tool, callNumber })

    const state = this.#matchingRule(tool)
    if (state) {
      state.injected = true
      const { fault } = state
      this.#event('fault.injected', {
        faultId: fault.id,
        tool,
        callNumber,
        effect: fault.effect.type,
      })
      if (fault.effect.type === 'throw') {
        const message = fault.effect.message ?? `injected failure for ${tool}`
        this.errorResults += 1
        this.#event('tool.throw', { tool, callNumber, faultId: fault.id, code: THROW_CODE })
        throw new InjectedFaultError(message, fault.id)
      }

      const durationMs = fault.effect.durationMs ?? 0
      await wait(durationMs, exec.signal)
      const message = fault.effect.message ?? `injected timeout for ${tool} after ${durationMs}ms`
      const result = textResult(message, TIMEOUT_CODE)
      this.errorResults += 1
      this.#event('tool.result', { tool, callNumber, isError: true, code: TIMEOUT_CODE })
      return result
    }

    try {
      const result = await next()
      if (result?.isError) this.errorResults += 1
      this.#event('tool.result', {
        tool,
        callNumber,
        isError: Boolean(result?.isError),
        code: result?.error?.info?.code,
      })
      return result
    } catch (error) {
      this.errorResults += 1
      this.#event('tool.throw', {
        tool,
        callNumber,
        code: error?.code,
        message: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  }

  snapshot() {
    return {
      callsByTool: Object.fromEntries([...this.callsByTool.entries()].sort()),
      errorResults: this.errorResults,
      injectedFaults: this.events.filter((event) => event.kind === 'fault.injected'),
      events: structuredClone(this.events),
    }
  }
}

export function createFaultController(scenario) {
  return new FaultController(scenario)
}

export const faultCodes = Object.freeze({
  timeout: TIMEOUT_CODE,
  throw: THROW_CODE,
})
