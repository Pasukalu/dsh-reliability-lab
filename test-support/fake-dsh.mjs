import { appendFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { REPORT_VERSION } from '../src/contracts.js'
import { reportEnvironment } from '../src/version.js'

const phase = process.env.DSH_REL_PHASE ?? 'headless'
const sessionRoot = process.env.DSH_REL_SESSION_ROOT
const sessionDirectory = join(sessionRoot, '--fake-workspace--', 'session-fake')
const sessionFile = join(sessionDirectory, 'session.jsonl')
const header = {
  type: 'session', version: 0, id: 'session-fake', createdAt: 0, delegationDepth: 0,
}

function jsonl(rows) {
  return `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`
}

async function writeFakeSession(open) {
  await mkdir(sessionDirectory, { recursive: true })
  const reason = process.env.FAKE_DSH_TURN_REASON ?? 'completed'
  const events = []
  const append = (type, data) => events.push({ type, seq: events.length, time: 0, data })
  append('turn/start', { turn: 1 })
  append('step/start', { turn: 1, step: 1 })
  if (process.env.FAKE_DSH_PUBLISH === '1') {
    append('tool/call', {
      turn: 1,
      step: 1,
      callId: 'fake-publish-1',
      name: 'release_publish',
      arguments: JSON.stringify({ releaseId: 'fake-release', privatePayload: 'fake-private' }),
    })
    append('tool/result', {
      turn: 1,
      step: 1,
      message: {
        id: 'fake-publish-message-1',
        role: 'user',
        source: { kind: 'tool', callId: 'fake-publish-1' },
        content: [{
          type: 'tool-result',
          toolCallId: 'fake-publish-1',
          content: [{ type: 'text', text: 'published' }],
          isError: false,
        }],
      },
    })
  }
  if (!open) {
    append('llm/retry', { turn: 1, step: 1, retry: 1 })
    append('step/end', { turn: 1, step: 1 })
    append('turn/end', { turn: 1, reason: { kind: reason } })
  }
  await writeFile(sessionFile, jsonl([header, ...events]), 'utf8')
}

async function findSessionFiles(root, output = []) {
  const entries = await readdir(root, { withFileTypes: true })
  for (const entry of entries) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) await findSessionFiles(path, output)
    else if (entry.isFile() && entry.name === 'session.jsonl') output.push(path)
  }
  return output
}

async function recoverSessions() {
  const files = await findSessionFiles(sessionRoot)
  let interruptedTurns = 0
  for (const file of files) {
    const rows = (await readFile(file, 'utf8'))
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line))
    const events = rows.slice(1)
    const activeTurns = new Map()
    const activeSteps = new Map()
    for (const event of events) {
      if (event.type === 'turn/start') activeTurns.set(event.data.turn, event.data)
      else if (event.type === 'turn/end') activeTurns.delete(event.data.turn)
      else if (event.type === 'step/start') activeSteps.set(`${event.data.turn}/${event.data.step}`, event.data)
      else if (event.type === 'step/end') activeSteps.delete(`${event.data.turn}/${event.data.step}`)
    }
    const closers = []
    let seq = events.length
    for (const step of activeSteps.values()) {
      closers.push({ type: 'step/end', seq: seq++, time: 0, data: { turn: step.turn, step: step.step } })
    }
    for (const turn of activeTurns.values()) {
      closers.push({
        type: 'turn/end',
        seq: seq++,
        time: 0,
        data: { turn: turn.turn, reason: { kind: 'interrupted' } },
      })
      interruptedTurns += 1
    }
    if (closers.length > 0) await appendFile(file, jsonl(closers), 'utf8')
  }
  const report = {
    schemaVersion: REPORT_VERSION,
    source: 'dsh-recovery-probe',
    generatedAt: new Date().toISOString(),
    status: files.length > 0 ? 'passed' : 'failed',
    environment: reportEnvironment(),
    summary: { listed: files.length, loaded: files.length, interruptedTurns, errors: files.length > 0 ? 0 : 1 },
    sessions: files.map(() => ({ id: 'session-fake' })),
    errors: files.length > 0 ? [] : [{ message: 'no fake sessions' }],
  }
  await writeFile(process.env.DSH_REL_RECOVERY_REPORT, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
}

const delayMs = Number(process.env.FAKE_DSH_DELAY_MS ?? 0)
if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs))

if (phase === 'crash') {
  await writeFakeSession(true)
  const readyFile = process.env.DSH_REL_CRASH_READY_FILE
  await mkdir(dirname(readyFile), { recursive: true })
  await writeFile(readyFile, 'ready\n', 'utf8')
  process.stdout.write('fake crash point reached\n')
  await new Promise(() => { setInterval(() => {}, 1_000) })
} else if (phase === 'recovery') {
  await recoverSessions()
  process.stdout.write('fake recovery complete\n')
  process.exitCode = 0
} else {
  if (process.env.FAKE_DSH_NO_SESSION !== '1') {
    await writeFakeSession(process.env.FAKE_DSH_OPEN_TURN === '1')
  }
  process.stdout.write('fake headless answer\n')
  if (process.env.FAKE_DSH_STDERR) process.stderr.write(`${process.env.FAKE_DSH_STDERR}\n`)
  process.exitCode = Number(process.env.FAKE_DSH_EXIT_CODE ?? 0)
}
