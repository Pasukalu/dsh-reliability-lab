import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzeSideEffects } from '../src/side-effects.js'

function event(type, seq, data) {
  return { type, seq, time: 0, data }
}

test('correlates native and Code Mode calls into a hashed idempotency ledger', () => {
  const sessions = [{
    file: '/session.jsonl',
    header: { id: 's1' },
    events: [
      event('tool/call', 0, {
        callId: 'native-1',
        name: 'release_publish',
        arguments: '{"releaseId":"release-key-alpha-secret","secret":"never-report-this"}',
      }),
      event('tool/result', 1, { message: { source: { callId: 'native-1' }, content: [] } }),
      event('tool/call', 2, {
        callId: 'native-2',
        name: 'release_publish',
        arguments: '{"secret":"never-report-this","releaseId":"release-key-alpha-secret"}',
      }),
      event('tool/result', 3, { message: { source: { callId: 'native-2' }, content: [] } }),
      event('tool/call', 4, {
        callId: 'native-bad',
        name: 'release_publish',
        arguments: '{"secret":"malformed-argument-secret"',
      }),
      event('tool/code-dispatch-start', 5, {
        subCallId: 'code-failed',
        name: 'release_publish',
        arguments: { releaseId: 'release-key-beta-secret' },
      }),
      event('tool/code-dispatch', 6, { subCallId: 'code-failed', isError: true }),
      event('tool/code-dispatch-start', 7, {
        subCallId: 'code-open',
        name: 'release_publish',
        arguments: { releaseId: 'release-key-gamma-secret' },
      }),
    ],
  }]
  const result = analyzeSideEffects(sessions, [{
    id: 'publish',
    tool: 'release_publish',
    keyPaths: ['/releaseId'],
  }])
  const ledger = result.byId.publish

  assert.deepEqual(ledger.summary, {
    executionCount: 5,
    succeededCount: 2,
    failedCount: 1,
    unsettledCount: 2,
    uniqueKeyCount: 3,
    missingKeyCount: 1,
    invalidArgumentCount: 1,
    duplicateAttemptCount: 1,
    duplicateSuccessCount: 1,
    atMostOnce: false,
    successfulAtMostOnce: false,
  })
  assert.equal(ledger.keys[0].keyHash.length, 64)
  assert.doesNotMatch(
    JSON.stringify(result),
    /never-report-this|malformed-argument-secret|release-key-alpha-secret|release-key-beta-secret|release-key-gamma-secret/,
  )
  assert.equal(ledger.unkeyedCalls[0].argumentError, 'invalid-json')
})

test('filters native and Code Mode events independently', () => {
  const sessions = [{
    file: '/session.jsonl',
    header: { id: 's1' },
    events: [
      event('tool/call', 0, { callId: 'native', name: 'publish', arguments: '{}' }),
      event('tool/code-dispatch-start', 1, { subCallId: 'code', name: 'publish', arguments: {} }),
    ],
  }]
  const result = analyzeSideEffects(sessions, [
    { id: 'native', tool: 'publish', source: 'native', keyPaths: [] },
    { id: 'code', tool: 'publish', source: 'code', keyPaths: [] },
  ])

  assert.equal(result.byId.native.summary.executionCount, 1)
  assert.equal(result.byId.code.summary.executionCount, 1)
})
