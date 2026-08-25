import { createHash } from 'node:crypto'

function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('non-finite number')
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  throw new Error(`unsupported ${typeof value} value`)
}

function pointerValue(value, pointer) {
  const segments = pointer.slice(1).split('/').map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
  let current = value
  for (const segment of segments) {
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, segment)) {
      return { found: false }
    }
    current = current[segment]
  }
  return { found: true, value: current }
}

function nativeResultCallId(event) {
  const message = event.data?.message
  if (typeof message?.source?.callId === 'string') return message.source.callId
  const block = message?.content?.find?.((candidate) => candidate?.type === 'tool-result')
  return typeof block?.toolCallId === 'string' ? block.toolCallId : undefined
}

function nativeResultIsError(event) {
  if (event.data?.error !== undefined) return true
  return Boolean(event.data?.message?.content?.find?.(
    (candidate) => candidate?.type === 'tool-result' && candidate.isError === true,
  ))
}

function executionRecords(sessions) {
  const output = []
  for (const session of sessions) {
    const native = new Map()
    const code = new Map()
    const add = (map, record) => {
      const pending = map.get(record.callId) ?? []
      pending.push(record)
      map.set(record.callId, pending)
      output.push(record)
    }
    const settle = (map, callId, isError, resultSeq) => {
      const record = map.get(callId)?.find((candidate) => candidate.status === 'unsettled')
      if (!record) return
      record.status = isError ? 'failed' : 'succeeded'
      record.resultSeq = resultSeq
    }

    for (const event of session.events) {
      if (event.type === 'tool/call') {
        let args
        let argumentError
        if (typeof event.data?.arguments !== 'string') {
          argumentError = 'arguments-not-string'
        } else {
          try {
            args = JSON.parse(event.data.arguments)
          } catch {
            argumentError = 'invalid-json'
          }
        }
        add(native, {
          sessionId: String(session.header?.id ?? ''),
          file: session.file,
          source: 'native',
          callId: String(event.data?.callId ?? ''),
          tool: event.data?.name,
          seq: event.seq,
          args,
          argumentError,
          status: 'unsettled',
        })
      } else if (event.type === 'tool/result') {
        const callId = nativeResultCallId(event)
        if (callId !== undefined) settle(native, callId, nativeResultIsError(event), event.seq)
      } else if (event.type === 'tool/code-dispatch-start') {
        add(code, {
          sessionId: String(session.header?.id ?? ''),
          file: session.file,
          source: 'code',
          callId: String(event.data?.subCallId ?? ''),
          tool: event.data?.name,
          seq: event.seq,
          args: event.data?.arguments,
          status: 'unsettled',
        })
      } else if (event.type === 'tool/code-dispatch') {
        const callId = event.data?.subCallId
        if (typeof callId === 'string') settle(code, callId, Boolean(event.data?.isError), event.seq)
      }
    }
  }
  return output
}

function keyFor(record, rule) {
  if (record.argumentError !== undefined) return { error: record.argumentError, missingPaths: [] }
  const missingPaths = []
  let selected = record.args
  if (rule.keyPaths.length > 0) {
    selected = [...rule.keyPaths].sort().map((pointer) => {
      const resolved = pointerValue(record.args, pointer)
      if (!resolved.found) missingPaths.push(pointer)
      return [pointer, resolved.value]
    })
  }
  if (missingPaths.length > 0) return { missingPaths }
  try {
    const canonical = canonicalJson(selected)
    return {
      hash: createHash('sha256').update(canonical).digest('hex'),
      missingPaths: [],
    }
  } catch {
    return { error: 'not-json-value', missingPaths: [] }
  }
}

/** Build a privacy-preserving side-effect ledger from native and Code Mode tool events. */
export function analyzeSideEffects(sessions, rules = []) {
  const records = executionRecords(sessions)
  const ledgers = rules.map((input) => {
    const rule = {
      ...input,
      source: input.source ?? 'all',
      keyPaths: input.keyPaths ?? [],
    }
    const matching = records.filter(
      (record) => record.tool === rule.tool && (rule.source === 'all' || record.source === rule.source),
    )
    const keys = new Map()
    const calls = []
    let missingKeyCount = 0
    let invalidArgumentCount = 0
    for (const record of matching) {
      const key = keyFor(record, rule)
      if (key.error !== undefined) invalidArgumentCount += 1
      if (key.hash === undefined) missingKeyCount += 1
      const call = {
        sessionId: record.sessionId,
        file: record.file,
        source: record.source,
        callId: record.callId,
        seq: record.seq,
        resultSeq: record.resultSeq,
        status: record.status,
        keyHash: key.hash ?? null,
        ...(key.missingPaths.length > 0 ? { missingPaths: key.missingPaths } : {}),
        ...(key.error !== undefined ? { argumentError: key.error } : {}),
      }
      calls.push(call)
      if (key.hash === undefined) continue
      const group = keys.get(key.hash) ?? []
      group.push(call)
      keys.set(key.hash, group)
    }

    const keyRows = [...keys.entries()].map(([keyHash, grouped]) => ({
      keyHash,
      attempts: grouped.length,
      succeeded: grouped.filter((call) => call.status === 'succeeded').length,
      failed: grouped.filter((call) => call.status === 'failed').length,
      unsettled: grouped.filter((call) => call.status === 'unsettled').length,
      calls: grouped,
    })).sort((a, b) => a.keyHash.localeCompare(b.keyHash))
    const duplicateAttemptCount = keyRows.reduce((sum, key) => sum + Math.max(0, key.attempts - 1), 0)
    const duplicateSuccessCount = keyRows.reduce((sum, key) => sum + Math.max(0, key.succeeded - 1), 0)
    const summary = {
      executionCount: matching.length,
      succeededCount: matching.filter((record) => record.status === 'succeeded').length,
      failedCount: matching.filter((record) => record.status === 'failed').length,
      unsettledCount: matching.filter((record) => record.status === 'unsettled').length,
      uniqueKeyCount: keyRows.length,
      missingKeyCount,
      invalidArgumentCount,
      duplicateAttemptCount,
      duplicateSuccessCount,
      atMostOnce: missingKeyCount === 0 && duplicateAttemptCount === 0,
      successfulAtMostOnce: missingKeyCount === 0 && duplicateSuccessCount === 0,
    }
    return {
      id: rule.id,
      tool: rule.tool,
      source: rule.source,
      keyPaths: [...rule.keyPaths],
      summary,
      keys: keyRows,
      unkeyedCalls: calls.filter((call) => call.keyHash === null),
    }
  })
  return {
    ruleCount: ledgers.length,
    executionCount: ledgers.reduce((sum, ledger) => sum + ledger.summary.executionCount, 0),
    duplicateAttemptCount: ledgers.reduce((sum, ledger) => sum + ledger.summary.duplicateAttemptCount, 0),
    duplicateSuccessCount: ledgers.reduce((sum, ledger) => sum + ledger.summary.duplicateSuccessCount, 0),
    byId: Object.fromEntries(ledgers.map((ledger) => [ledger.id, ledger])),
  }
}
