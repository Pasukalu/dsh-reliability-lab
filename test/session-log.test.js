import test from 'node:test'
import assert from 'node:assert/strict'
import {
  analyzeSessionLog,
  buildSessionEventTimeline,
  deriveReplayEntries,
  parseSessionJsonl,
  SessionLogError,
} from '../src/session-log.js'

function jsonl(events) {
  const header = { type: 'session', version: 0, id: 's1', createdAt: 0, delegationDepth: 0 }
  return `${[header, ...events].map((row) => JSON.stringify(row)).join('\n')}\n`
}

test('audits contiguous interrupted turns from raw DSH JSONL', () => {
  const parsed = parseSessionJsonl(jsonl([
    { type: 'turn/start', seq: 0, time: 0, data: { turn: 1 } },
    { type: 'turn/end', seq: 1, time: 0, data: { turn: 1, reason: { kind: 'interrupted' } } },
  ]))
  const analysis = analyzeSessionLog(parsed)

  assert.equal(analysis.sequenceContiguous, true)
  assert.equal(analysis.openTurnCount, 0)
  assert.equal(analysis.interruptedTurnCount, 1)
  assert.deepEqual(analysis.eventTypes, { 'turn/start': 1, 'turn/end': 1 })
})

test('reports non-contiguous sequence and an orphan turn', () => {
  const analysis = analyzeSessionLog(jsonl([
    { type: 'turn/start', seq: 1, time: 0, data: { turn: 1 } },
  ]))
  assert.equal(analysis.sequenceContiguous, false)
  assert.equal(analysis.openTurnCount, 1)
})

test('rejects packed rows with a remediation hint', () => {
  assert.throws(
    () => parseSessionJsonl(jsonl([
      { type: 'text-chunks', seq0: 0, time0: 0, data: {} },
    ])),
    (error) => error instanceof SessionLogError && /packChunks: false/.test(error.message),
  )
})

test('derives completed replay streams in call order', () => {
  const entries = deriveReplayEntries(jsonl([
    { type: 'assistant/chunk', seq: 0, time: 0, data: { turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'ok' } } },
    { type: 'assistant/chunk', seq: 1, time: 0, data: { turn: 1, step: 1, chunk: { type: 'finish', reason: { kind: 'stop' } } } },
  ]))
  assert.equal(entries.length, 1)
  assert.equal(entries[0].kind, 'chunks')
  assert.equal(entries[0].chunks.at(-1).type, 'finish')
})

test('accepts projected replay rows whose seq/time envelopes were scrubbed', () => {
  const entries = deriveReplayEntries(jsonl([
    { type: 'assistant/chunk', data: { turn: 1, step: 1, chunk: { type: 'finish', reason: { kind: 'stop' } } } },
  ]))
  assert.equal(entries.length, 1)
  assert.equal(entries[0].chunks[0].type, 'finish')
})

test('builds a chronological cross-session timeline without copying payloads', () => {
  const timeline = buildSessionEventTimeline([
    {
      file: '/sessions/root/session.jsonl',
      header: { id: 'root', delegationDepth: 0 },
      events: [{
        type: 'turn/start',
        seq: 0,
        time: 20,
        data: { turn: 1, secret: 'must-not-leak' },
      }],
    },
    {
      file: '/sessions/child/session.jsonl',
      header: { id: 'child', origin: 'subagent', delegationDepth: 1 },
      events: [{ type: 'step/start', seq: 0, time: 10, data: { turn: 2, step: 3 } }],
    },
  ])

  assert.deepEqual(timeline.map((event) => event.sessionId), ['child', 'root'])
  assert.deepEqual(timeline.map((event) => event.relativeTimeMs), [0, 10])
  assert.equal(timeline[0].sessionOrigin, 'subagent')
  assert.equal(timeline[0].turn, 2)
  assert.equal(timeline[0].step, 3)
  assert.doesNotMatch(JSON.stringify(timeline), /must-not-leak/)
  assert.equal('data' in timeline[0], false)
})
