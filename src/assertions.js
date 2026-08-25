function comparison(assertion, actual) {
  if (assertion.equals !== undefined) {
    return { passed: actual === assertion.equals, expected: `equals ${assertion.equals}` }
  }
  if (assertion.min !== undefined) {
    return { passed: actual >= assertion.min, expected: `at least ${assertion.min}` }
  }
  if (assertion.max !== undefined) {
    return { passed: actual <= assertion.max, expected: `at most ${assertion.max}` }
  }
  return { passed: actual === assertion.count, expected: `equals ${assertion.count}` }
}

export function evaluateAssertions(assertions, facts) {
  return assertions.map((assertion, index) => {
    let actual
    if (assertion.type === 'fault.injected') {
      actual = facts.injectedFaults?.length ?? 0
    } else if (assertion.type === 'replay.patchCount') {
      actual = facts.replayPatchCount ?? 0
    } else if (assertion.type === 'tool.callCount') {
      actual = facts.callsByTool?.[assertion.tool] ?? 0
    } else if (assertion.type === 'result.errorCount') {
      actual = facts.errorCount ?? 0
    } else if (assertion.type === 'process.exitCode') {
      actual = facts.process?.exitCode ?? null
    } else if (assertion.type === 'process.timedOut') {
      actual = facts.process?.timedOut ?? false
    } else if (assertion.type === 'crash.readyObserved') {
      actual = facts.crash?.process?.readyObserved ?? false
    } else if (assertion.type === 'crash.exitCode') {
      actual = facts.crash?.process?.exitCode ?? null
    } else if (assertion.type === 'crash.openTurnCount') {
      actual = facts.crash?.sessions?.openTurnCount ?? 0
    } else if (assertion.type === 'recovery.exitCode') {
      actual = facts.recovery?.process?.exitCode ?? null
    } else if (assertion.type === 'recovery.timedOut') {
      actual = facts.recovery?.process?.timedOut ?? false
    } else if (assertion.type === 'recovery.loadedSessionCount') {
      actual = facts.recovery?.report?.summary?.loaded ?? 0
    } else if (assertion.type === 'session.count') {
      actual = facts.sessions?.count ?? 0
    } else if (assertion.type === 'session.sequenceContiguous') {
      actual = facts.sessions?.sequenceContiguous ?? true
    } else if (assertion.type === 'session.openTurnCount') {
      actual = facts.sessions?.openTurnCount ?? 0
    } else if (assertion.type === 'session.interruptedTurnCount') {
      actual = facts.sessions?.interruptedTurnCount ?? 0
    } else if (assertion.type === 'session.turnReasonCount') {
      actual = facts.sessions?.turnReasons?.[assertion.reason] ?? 0
    } else if (assertion.type === 'session.eventCount') {
      actual = facts.sessions?.eventTypes?.[assertion.eventType] ?? 0
    } else if (assertion.type.startsWith('session.graph.')) {
      const field = assertion.type.slice('session.graph.'.length)
      actual = facts.sessions?.graph?.[field]
      if (actual === undefined) {
        actual = ['valid', 'depthConsistent'].includes(field) ? false : 0
      }
    } else if (assertion.type.startsWith('sideEffect.')) {
      const field = assertion.type.slice('sideEffect.'.length)
      actual = facts.sessions?.sideEffects?.byId?.[assertion.effect]?.summary?.[field]
      if (actual === undefined) {
        actual = ['atMostOnce', 'successfulAtMostOnce'].includes(field) ? false : 0
      }
    } else {
      return {
        index,
        type: assertion.type,
        passed: false,
        expected: 'a supported assertion type',
        actual: null,
        message: `unsupported assertion ${assertion.type}`,
      }
    }

    const checked = comparison(assertion, actual)
    const label = assertion.effect === undefined
      ? assertion.type
      : `${assertion.type}[${assertion.effect}]`
    const renderedActual = typeof actual === 'string' ? JSON.stringify(actual) : String(actual)
    return {
      index,
      type: assertion.type,
      ...(assertion.effect === undefined ? {} : { effect: assertion.effect }),
      passed: checked.passed,
      expected: checked.expected,
      actual,
      message: checked.passed
        ? `${label} passed`
        : `${label} expected ${checked.expected}, received ${renderedActual}`,
    }
  })
}
