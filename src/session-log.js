import { readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { analyzeSessionGraph } from './session-graph.js'
import { analyzeSideEffects } from './side-effects.js'

const packedRowTypes = new Set(['text-chunks', 'reasoning-chunks', 'tool-call-chunks'])

export class SessionLogError extends Error {
  constructor(message, source = 'session JSONL', options) {
    super(`${source}: ${message}`, options)
    this.name = 'SessionLogError'
    this.source = source
  }
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parseLine(line, lineNumber, source) {
  try {
    return JSON.parse(line)
  } catch (error) {
    throw new SessionLogError(`line ${lineNumber} contains invalid JSON`, source, { cause: error })
  }
}

/** Parse an uncompressed, unpacked DSH session artifact without DSH runtime dependencies. */
export function parseSessionJsonl(text, source = 'session JSONL', options = {}) {
  const rows = text
    .split(/\r?\n/)
    .map((line, index) => ({ line, lineNumber: index + 1 }))
    .filter((row) => row.line.trim() !== '')
  if (rows.length === 0) throw new SessionLogError('file is empty', source)

  const header = parseLine(rows[0].line, rows[0].lineNumber, source)
  if (!object(header) || header.type !== 'session') {
    throw new SessionLogError('first non-empty line must be a session header', source)
  }

  const events = []
  for (const row of rows.slice(1)) {
    const event = parseLine(row.line, row.lineNumber, source)
    if (!object(event)) {
      throw new SessionLogError(`line ${row.lineNumber} must be a JSON object`, source)
    }
    if (packedRowTypes.has(event.type)) {
      throw new SessionLogError(
        `line ${row.lineNumber} is a packed ${event.type} row; run with packChunks: false`,
        source,
      )
    }
    if (typeof event.type !== 'string' || event.type.trim() === '') {
      throw new SessionLogError(`line ${row.lineNumber} has no event type`, source)
    }
    if (event.seq === undefined && options.allowProjected === true) event.seq = events.length
    if (event.time === undefined && options.allowProjected === true) event.time = 0
    if (!Number.isSafeInteger(event.seq) || event.seq < 0) {
      throw new SessionLogError(`line ${row.lineNumber} has an invalid seq`, source)
    }
    events.push(event)
  }
  return { header, events }
}

/** Fold the durability invariants needed by reliability assertions. */
export function analyzeSessionLog(input, source = 'session JSONL') {
  const parsed = typeof input === 'string' ? parseSessionJsonl(input, source) : input
  const eventTypes = {}
  const turnReasons = {}
  const activeTurns = new Set()
  const activeSteps = new Set()
  const violations = []
  let sequenceContiguous = true

  for (const [index, event] of parsed.events.entries()) {
    if (event.seq !== index) sequenceContiguous = false
    eventTypes[event.type] = (eventTypes[event.type] ?? 0) + 1
    if (event.type === 'turn/start') {
      const turn = event.data?.turn
      if (activeTurns.size > 0) violations.push(`turn/start seq ${event.seq} overlaps an open turn`)
      if (activeTurns.has(turn)) violations.push(`turn/start seq ${event.seq} duplicates turn ${turn}`)
      activeTurns.add(turn)
    } else if (event.type === 'turn/end') {
      const turn = event.data?.turn
      if (!activeTurns.delete(turn)) violations.push(`turn/end seq ${event.seq} has no matching turn/start`)
      const reason = event.data?.reason?.kind
      if (typeof reason === 'string') turnReasons[reason] = (turnReasons[reason] ?? 0) + 1
      for (const step of activeSteps) {
        if (step.startsWith(`${String(turn)}/`)) {
          violations.push(`turn/end seq ${event.seq} closes turn ${turn} with an open step`)
          activeSteps.delete(step)
        }
      }
    } else if (event.type === 'step/start') {
      const key = `${String(event.data?.turn)}/${String(event.data?.step)}`
      if (!activeTurns.has(event.data?.turn)) {
        violations.push(`step/start seq ${event.seq} is outside its turn`)
      }
      if (activeSteps.has(key)) violations.push(`step/start seq ${event.seq} duplicates ${key}`)
      activeSteps.add(key)
    } else if (event.type === 'step/end') {
      const key = `${String(event.data?.turn)}/${String(event.data?.step)}`
      if (!activeSteps.delete(key)) violations.push(`step/end seq ${event.seq} has no matching step/start`)
    }
  }

  return {
    header: structuredClone(parsed.header),
    eventCount: parsed.events.length,
    eventTypes,
    turnReasons,
    sequenceContiguous,
    openTurnCount: activeTurns.size,
    openStepCount: activeSteps.size,
    interruptedTurnCount: turnReasons.interrupted ?? 0,
    structuralViolations: violations,
  }
}

async function readSessionInspection(file) {
  const target = resolve(file)
  const text = await readFile(target, 'utf8')
  const parsed = parseSessionJsonl(text, target)
  return {
    parsed: { file: target, ...parsed },
    inspection: { file: target, ...analyzeSessionLog(parsed, target) },
  }
}

export async function inspectSessionFile(file) {
  return (await readSessionInspection(file)).inspection
}

async function findFiles(directory, output) {
  const entries = await readdir(directory, { withFileTypes: true })
  for (const entry of entries) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) await findFiles(path, output)
    else if (entry.isFile() && entry.name === 'session.jsonl') output.push(path)
  }
}

export async function findSessionLogs(root) {
  const files = []
  try {
    await findFiles(resolve(root), files)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  return files.sort()
}

/** Project durable events into a payload-free, cross-session evidence timeline. */
export function buildSessionEventTimeline(parsedSessions) {
  const ordered = [...parsedSessions].sort((a, b) => {
    const leftDepth = Number.isSafeInteger(a.header?.delegationDepth)
      ? a.header.delegationDepth
      : Number.MAX_SAFE_INTEGER
    const rightDepth = Number.isSafeInteger(b.header?.delegationDepth)
      ? b.header.delegationDepth
      : Number.MAX_SAFE_INTEGER
    if (leftDepth !== rightDepth) return leftDepth - rightDepth
    const left = `${String(a.header?.id ?? '')}\u0000${a.file}`
    const right = `${String(b.header?.id ?? '')}\u0000${b.file}`
    return left < right ? -1 : left > right ? 1 : 0
  })
  const rows = ordered.flatMap((session, sessionOrder) => session.events.map((event) => ({
    sessionOrder,
    sessionId: String(session.header?.id ?? ''),
    sessionOrigin: session.header?.origin === 'subagent' ? 'subagent' : 'root-or-fork',
    delegationDepth: Number.isSafeInteger(session.header?.delegationDepth)
      ? session.header.delegationDepth
      : null,
    file: session.file,
    seq: event.seq,
    time: Number.isFinite(event.time) ? event.time : null,
    type: event.type,
    turn: Number.isSafeInteger(event.data?.turn) ? event.data.turn : null,
    step: Number.isSafeInteger(event.data?.step) ? event.data.step : null,
  })))
  rows.sort((left, right) => {
    if (left.time !== null && right.time !== null && left.time !== right.time) {
      return left.time - right.time
    }
    if (left.time !== null && right.time === null) return -1
    if (left.time === null && right.time !== null) return 1
    if (left.sessionOrder !== right.sessionOrder) return left.sessionOrder - right.sessionOrder
    return left.seq - right.seq
  })
  const firstTime = rows.reduce(
    (minimum, row) => row.time !== null && (minimum === null || row.time < minimum) ? row.time : minimum,
    null,
  )
  return rows.map(({ sessionOrder: _sessionOrder, ...row }, index) => ({
    index,
    ...row,
    relativeTimeMs: firstTime === null || row.time === null ? null : row.time - firstTime,
  }))
}

export async function inspectSessionRoot(root, options = {}) {
  const files = await findSessionLogs(root)
  const sessions = []
  const parsedSessions = []
  const parseErrors = []
  for (const file of files) {
    try {
      const inspected = await readSessionInspection(file)
      sessions.push(inspected.inspection)
      parsedSessions.push(inspected.parsed)
    } catch (error) {
      parseErrors.push({ file, message: error instanceof Error ? error.message : String(error) })
    }
  }

  const eventTypes = {}
  const turnReasons = {}
  for (const session of sessions) {
    for (const [type, count] of Object.entries(session.eventTypes)) {
      eventTypes[type] = (eventTypes[type] ?? 0) + count
    }
    for (const [reason, count] of Object.entries(session.turnReasons)) {
      turnReasons[reason] = (turnReasons[reason] ?? 0) + count
    }
  }
  const graph = analyzeSessionGraph(sessions)
  const sideEffects = analyzeSideEffects(parsedSessions, options.sideEffects ?? [])
  const eventTimeline = buildSessionEventTimeline(parsedSessions)
  return {
    root: resolve(root),
    count: files.length,
    parsedCount: sessions.length,
    sequenceContiguous: parseErrors.length === 0 && sessions.every((session) => session.sequenceContiguous),
    openTurnCount: sessions.reduce((sum, session) => sum + session.openTurnCount, 0),
    openStepCount: sessions.reduce((sum, session) => sum + session.openStepCount, 0),
    interruptedTurnCount: turnReasons.interrupted ?? 0,
    eventCount: sessions.reduce((sum, session) => sum + session.eventCount, 0),
    eventTypes,
    turnReasons,
    parseErrors,
    structuralViolationCount: sessions.reduce(
      (sum, session) => sum + session.structuralViolations.length,
      0,
    ),
    graph,
    sideEffects,
    eventTimeline,
    sessions,
  }
}

/** Derive ordinary replay calls from assistant/chunk events in an unpacked fixture. */
export function deriveReplayEntries(input, source = 'session JSONL') {
  const parsed = typeof input === 'string'
    ? parseSessionJsonl(input, source, { allowProjected: true })
    : input
  const entries = []
  let key
  let chunks = []

  const close = () => {
    if (chunks.length === 0) return
    if (chunks.at(-1)?.type !== 'finish') {
      throw new SessionLogError(`model call ${key ?? '?'} ends without a finish chunk`, source)
    }
    entries.push({ kind: 'chunks', chunks })
    key = undefined
    chunks = []
  }

  for (const event of parsed.events) {
    if (event.type !== 'assistant/chunk') continue
    const nextKey = `${String(event.data?.turn)}/${String(event.data?.step)}`
    const chunk = event.data?.chunk
    if (!object(chunk) || typeof chunk.type !== 'string') {
      throw new SessionLogError(`assistant/chunk seq ${event.seq} has no valid chunk`, source)
    }
    if (chunks.length > 0 && key !== nextKey) close()
    if (chunks.length === 0) key = nextKey
    chunks.push(structuredClone(chunk))
    if (chunk.type === 'finish') close()
  }
  close()
  return entries
}
