import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const delayMs = Number(process.env.FAKE_DSH_DELAY_MS ?? 0)
if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs))

if (process.env.FAKE_DSH_NO_SESSION !== '1') {
  const directory = join(process.env.DSH_REL_SESSION_ROOT, '--fake-workspace--', 'session-fake')
  await mkdir(directory, { recursive: true })
  const reason = process.env.FAKE_DSH_TURN_REASON ?? 'completed'
  const events = [
    { type: 'turn/start', seq: 0, time: 0, data: { turn: 1 } },
    { type: 'step/start', seq: 1, time: 0, data: { turn: 1, step: 1 } },
    { type: 'llm/retry', seq: 2, time: 0, data: { turn: 1, step: 1, retry: 1 } },
    { type: 'step/end', seq: 3, time: 0, data: { turn: 1, step: 1 } },
  ]
  if (process.env.FAKE_DSH_OPEN_TURN !== '1') {
    events.push({ type: 'turn/end', seq: 4, time: 0, data: { turn: 1, reason: { kind: reason } } })
  }
  const header = {
    type: 'session', version: 0, id: 'session-fake', createdAt: 0, delegationDepth: 0,
  }
  await writeFile(
    join(directory, 'session.jsonl'),
    `${[header, ...events].map((row) => JSON.stringify(row)).join('\n')}\n`,
    'utf8',
  )
}

process.stdout.write('fake headless answer\n')
if (process.env.FAKE_DSH_STDERR) process.stderr.write(`${process.env.FAKE_DSH_STDERR}\n`)
process.exitCode = Number(process.env.FAKE_DSH_EXIT_CODE ?? 0)
