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
      actual = facts.injectedFaults.length
    } else if (assertion.type === 'tool.callCount') {
      actual = facts.callsByTool[assertion.tool] ?? 0
    } else if (assertion.type === 'result.errorCount') {
      actual = facts.errorCount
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
    return {
      index,
      type: assertion.type,
      passed: checked.passed,
      expected: checked.expected,
      actual,
      message: checked.passed
        ? `${assertion.type} passed`
        : `${assertion.type} expected ${checked.expected}, received ${actual}`,
    }
  })
}
